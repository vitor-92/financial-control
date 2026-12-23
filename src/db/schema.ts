import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Conventions (enforced by .claude/rules/database.md and ADR-0002):
 *  - Money is ALWAYS integer cents in columns suffixed `_cents`. Signed where it
 *    represents a flow: negative = money out, positive = money in.
 *  - Calendar dates are ISO `YYYY-MM-DD` text (local Brazilian date, no time zone).
 *  - Timestamps are ISO-8601 UTC text.
 *  - IDs from Pluggy are kept verbatim; local-only rows use `crypto.randomUUID()`.
 */

const timestamps = {
  createdAt: text("created_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  updatedAt: text("updated_at").notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
};

/** A Pluggy "Item": one consented connection to one institution. */
export const connections = sqliteTable("connections", {
  id: text("id").primaryKey(),
  connectorId: integer("connector_id").notNull(),
  connectorName: text("connector_name").notNull(),
  /**
   * How the connection is shown. Set by the user, or derived by the sync for aggregator items
   * (MeuPluggy → "Nubank"). Never overwritten by the sync once set.
   */
  displayName: text("display_name"),
  connectorImageUrl: text("connector_image_url"),
  primaryColor: text("primary_color"),
  isSandbox: integer("is_sandbox", { mode: "boolean" }).notNull().default(false),
  status: text("status").notNull(),
  executionStatus: text("execution_status"),
  errorMessage: text("error_message"),
  lastUpdatedAt: text("last_updated_at"),
  consentExpiresAt: text("consent_expires_at"),
  ...timestamps,
});

export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    connectionId: text("connection_id").references(() => connections.id, { onDelete: "cascade" }),
    source: text("source", { enum: ["pluggy", "manual"] }).notNull(),
    type: text("type", { enum: ["BANK", "CREDIT", "INVESTMENT", "CASH"] }).notNull(),
    subtype: text("subtype"),
    name: text("name").notNull(),
    displayName: text("display_name"),
    number: text("number"),
    currency: text("currency").notNull().default("BRL"),
    /** Bank: available balance. Credit card: amount owed (positive = you owe). */
    balanceCents: integer("balance_cents").notNull().default(0),
    creditLimitCents: integer("credit_limit_cents"),
    isHidden: integer("is_hidden", { mode: "boolean" }).notNull().default(false),
    includeInNetWorth: integer("include_in_net_worth", { mode: "boolean" }).notNull().default(true),
    ...timestamps,
  },
  (t) => [index("accounts_connection_idx").on(t.connectionId)],
);

export const CATEGORY_KINDS = ["expense", "income", "transfer"] as const;
/** Budget "buckets" used by the 50/30/20 planner. */
export const CATEGORY_GROUPS = ["renda", "essencial", "estilo", "financeiro", "transferencia"] as const;

export const categories = sqliteTable("categories", {
  id: text("id").primaryKey(), // slug, e.g. "mercado"
  name: text("name").notNull(),
  kind: text("kind", { enum: CATEGORY_KINDS }).notNull(),
  group: text("group", { enum: CATEGORY_GROUPS }).notNull(),
  icon: text("icon").notNull().default("circle"),
  color: text("color").notNull().default("#64748b"),
  sortOrder: integer("sort_order").notNull().default(0),
  isSystem: integer("is_system", { mode: "boolean" }).notNull().default(true),
});

export const CATEGORY_SOURCES = ["pluggy", "rule", "user", "default"] as const;

export const transactions = sqliteTable(
  "transactions",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    description: text("description").notNull(),
    descriptionRaw: text("description_raw"),
    merchantName: text("merchant_name"),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("BRL"),
    status: text("status", { enum: ["PENDING", "POSTED"] }).notNull().default("POSTED"),
    pluggyCategoryId: text("pluggy_category_id"),
    pluggyCategory: text("pluggy_category"),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "set null" }),
    categorySource: text("category_source", { enum: CATEGORY_SOURCES }).notNull().default("default"),
    /** Excluded transactions are hidden from every report and budget. */
    isExcluded: integer("is_excluded", { mode: "boolean" }).notNull().default(false),
    /** Review inbox: new or low-confidence transactions wait here for a human glance. */
    needsReview: integer("needs_review", { mode: "boolean" }).notNull().default(true),
    installmentNumber: integer("installment_number"),
    totalInstallments: integer("total_installments"),
    notes: text("notes"),
    importFormat: text("import_format", { enum: ["csv", "ofx"] }),
    importReference: text("import_reference"),
    ...timestamps,
  },
  (t) => [
    index("tx_account_date_idx").on(t.accountId, t.date),
    index("tx_date_idx").on(t.date),
    index("tx_category_idx").on(t.categoryId),
    index("tx_review_idx").on(t.needsReview),
    uniqueIndex("tx_import_identity_uq").on(t.accountId, t.importFormat, t.importReference),
  ],
);

export const RULE_MATCH_TYPES = ["contains", "equals", "starts_with", "regex"] as const;

/** User-defined categorization rules, evaluated by priority (lower first). */
export const rules = sqliteTable("rules", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  priority: integer("priority").notNull().default(100),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  matchType: text("match_type", { enum: RULE_MATCH_TYPES }).notNull().default("contains"),
  pattern: text("pattern").notNull(),
  direction: text("direction", { enum: ["any", "in", "out"] }).notNull().default("any"),
  minAmountCents: integer("min_amount_cents"),
  maxAmountCents: integer("max_amount_cents"),
  accountId: text("account_id").references(() => accounts.id, { onDelete: "cascade" }),
  setCategoryId: text("set_category_id").references(() => categories.id, { onDelete: "cascade" }),
  setDescription: text("set_description"),
  setExcluded: integer("set_excluded", { mode: "boolean" }),
  timesApplied: integer("times_applied").notNull().default(0),
  ...timestamps,
});

/** Monthly spending limit per category (YNAB/Monarch style), optional rollover. */
export const budgets = sqliteTable(
  "budgets",
  {
    id: text("id").primaryKey(),
    categoryId: text("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    amountCents: integer("amount_cents").notNull(),
    rollover: integer("rollover", { mode: "boolean" }).notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex("budgets_category_uq").on(t.categoryId)],
);

export const goals = sqliteTable("goals", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  icon: text("icon").notNull().default("target"),
  color: text("color").notNull().default("#10b981"),
  targetCents: integer("target_cents").notNull(),
  targetDate: text("target_date"),
  /** When set, progress mirrors this account's balance instead of manual contributions. */
  linkedAccountId: text("linked_account_id").references(() => accounts.id, { onDelete: "set null" }),
  status: text("status", { enum: ["active", "achieved", "archived"] }).notNull().default("active"),
  priority: integer("priority").notNull().default(100),
  ...timestamps,
});

export const goalContributions = sqliteTable(
  "goal_contributions",
  {
    id: text("id").primaryKey(),
    goalId: text("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    amountCents: integer("amount_cents").notNull(),
    note: text("note"),
    createdAt: timestamps.createdAt,
  },
  (t) => [index("goal_contrib_goal_idx").on(t.goalId)],
);

export const syncRuns = sqliteTable("sync_runs", {
  id: text("id").primaryKey(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  status: text("status", { enum: ["running", "success", "partial", "error"] }).notNull(),
  trigger: text("trigger", { enum: ["manual", "cli", "connect", "mcp"] }).notNull(),
  connectionsSynced: integer("connections_synced").notNull().default(0),
  accountsSynced: integer("accounts_synced").notNull().default(0),
  transactionsCreated: integer("transactions_created").notNull().default(0),
  transactionsUpdated: integer("transactions_updated").notNull().default(0),
  transactionsRemoved: integer("transactions_removed").notNull().default(0),
  log: text("log"),
});

/** Small key/value store for user preferences (JSON values). */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamps.updatedAt,
});

export type Connection = typeof connections.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type NewTransaction = typeof transactions.$inferInsert;
export type Rule = typeof rules.$inferSelect;
export type Budget = typeof budgets.$inferSelect;
export type Goal = typeof goals.$inferSelect;
export type GoalContribution = typeof goalContributions.$inferSelect;
export type SyncRun = typeof syncRuns.$inferSelect;
export type CategoryGroup = (typeof CATEGORY_GROUPS)[number];
export type CategoryKind = (typeof CATEGORY_KINDS)[number];
