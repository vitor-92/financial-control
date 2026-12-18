import { and, between, count, desc, eq, inArray, like, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { ReportTx } from "@/core/cashflow";
import { monthRange, type ISODate, type ISOMonth } from "@/core/dates";
import type { DB } from "@/db/client";
import { accounts, categories, connections, transactions } from "@/db/schema";
import { connectionBrand } from "@/integrations/pluggy/institutions";
import { newId, nowIso } from "./ids";
import type { AccountFilter } from "./scope";

/** SQL clause for an account scope; `null`/omitted = no restriction, `[]` = matches nothing. */
export function accountClause(filter: AccountFilter | undefined): SQL | undefined {
  const ids = filter?.accountIds;
  if (ids == null) return undefined;
  return ids.length ? inArray(transactions.accountId, [...ids]) : sql`0`;
}

export const transactionFiltersSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  accountId: z.string().optional(),
  /** Account scope (see server/scope). Combined with `accountId` by AND. */
  accountIds: z.array(z.string()).nullable().optional(),
  categoryId: z.string().optional(),
  search: z.string().max(100).optional(),
  needsReview: z.boolean().optional(),
  direction: z.enum(["in", "out"]).optional(),
  includeExcluded: z.boolean().default(true),
  limit: z.number().int().min(1).max(1000).default(200),
  offset: z.number().int().min(0).default(0),
});
export type TransactionFilters = z.input<typeof transactionFiltersSchema>;

function whereFor(f: z.output<typeof transactionFiltersSchema>): SQL | undefined {
  const clauses: (SQL | undefined)[] = [];
  if (f.month) {
    const r = monthRange(f.month);
    clauses.push(between(transactions.date, r.start, r.end));
  }
  if (f.from) clauses.push(sql`${transactions.date} >= ${f.from}`);
  if (f.to) clauses.push(sql`${transactions.date} <= ${f.to}`);
  if (f.accountId) clauses.push(eq(transactions.accountId, f.accountId));
  clauses.push(accountClause({ accountIds: f.accountIds }));
  if (f.categoryId) clauses.push(f.categoryId === "sem-categoria" ? sql`${transactions.categoryId} is null` : eq(transactions.categoryId, f.categoryId));
  if (f.needsReview != null) clauses.push(eq(transactions.needsReview, f.needsReview));
  if (f.direction === "in") clauses.push(sql`${transactions.amountCents} > 0`);
  if (f.direction === "out") clauses.push(sql`${transactions.amountCents} < 0`);
  if (!f.includeExcluded) clauses.push(eq(transactions.isExcluded, false));
  if (f.search) {
    const q = `%${f.search.replace(/[%_]/g, "")}%`;
    clauses.push(or(like(transactions.description, q), like(transactions.merchantName, q), like(transactions.descriptionRaw, q), like(transactions.notes, q)));
  }
  return and(...clauses);
}

export function listTransactions(db: DB, filters: TransactionFilters = {}) {
  const f = transactionFiltersSchema.parse(filters);
  const where = whereFor(f);
  const rows = db
    .select({
      tx: transactions,
      accountName: sql<string>`coalesce(${accounts.displayName}, ${accounts.name})`,
      accountType: accounts.type,
      connection: {
        connectorName: connections.connectorName,
        connectorImageUrl: connections.connectorImageUrl,
        primaryColor: connections.primaryColor,
        displayName: connections.displayName,
      },
      category: { id: categories.id, name: categories.name, icon: categories.icon, color: categories.color, kind: categories.kind },
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(connections, eq(connections.id, accounts.connectionId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(where)
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .limit(f.limit)
    .offset(f.offset)
    .all()
    .map(({ connection, ...r }) => {
      const brand = connection?.connectorName ? connectionBrand(connection) : null;
      return { ...r, institution: brand ? { name: brand.label, imageUrl: brand.imageUrl, color: brand.color } : null };
    });
  const total = db.select({ n: count() }).from(transactions).where(where).get()?.n ?? 0;
  return { rows, total };
}

export type TransactionRow = ReturnType<typeof listTransactions>["rows"][number];

export function countNeedsReview(db: DB, filter?: AccountFilter): number {
  return db.select({ n: count() }).from(transactions).where(and(eq(transactions.needsReview, true), accountClause(filter))).get()?.n ?? 0;
}

/** Joined, report-ready view (see core/cashflow for the semantics). */
export function reportTransactions(db: DB, from: ISODate, to: ISODate, filter?: AccountFilter): Array<ReportTx & { id: string; description: string; merchantName: string | null; accountId: string; totalInstallments: number | null }> {
  return db
    .select({
      id: transactions.id,
      date: transactions.date,
      amountCents: transactions.amountCents,
      description: transactions.description,
      merchantName: transactions.merchantName,
      accountId: transactions.accountId,
      totalInstallments: transactions.totalInstallments,
      categoryId: transactions.categoryId,
      categoryKind: categories.kind,
      categoryGroup: categories.group,
      isExcluded: transactions.isExcluded,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(and(between(transactions.date, from, to), eq(accounts.isHidden, false), accountClause(filter)))
    .all();
}

export const transactionPatchSchema = z
  .object({
    categoryId: z.string().nullable(),
    description: z.string().min(1).max(200),
    notes: z.string().max(1000).nullable(),
    isExcluded: z.boolean(),
    needsReview: z.boolean(),
  })
  .partial();

export function updateTransaction(db: DB, id: string, patch: z.input<typeof transactionPatchSchema>) {
  const p = transactionPatchSchema.parse(patch);
  const set: Partial<typeof transactions.$inferInsert> = { ...p, updatedAt: nowIso() };
  if (p.categoryId !== undefined) {
    set.categorySource = "user";
    set.needsReview = p.needsReview ?? false;
  }
  return db.update(transactions).set(set).where(eq(transactions.id, id)).run().changes;
}

export function markReviewed(db: DB, ids: string[]) {
  if (ids.length === 0) return 0;
  return db
    .update(transactions)
    .set({ needsReview: false, updatedAt: nowIso() })
    .where(sql`${transactions.id} in ${ids}`)
    .run().changes;
}

export const manualTransactionSchema = z.object({
  accountId: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().min(1).max(200),
  amountCents: z.number().int().refine((v) => v !== 0, "Valor não pode ser zero"),
  categoryId: z.string().nullable(),
  notes: z.string().max(1000).nullable().optional(),
});

export function createManualTransaction(db: DB, input: z.input<typeof manualTransactionSchema>) {
  const v = manualTransactionSchema.parse(input);
  const id = newId();
  db.insert(transactions)
    .values({ ...v, id, notes: v.notes ?? null, categorySource: "user", needsReview: false, status: "POSTED" })
    .run();
  return id;
}

export function deleteManualTransaction(db: DB, id: string) {
  const row = db
    .select({ source: accounts.source })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(eq(transactions.id, id))
    .get();
  if (row?.source !== "manual") throw new Error("Só é possível excluir transações de contas manuais; use 'Ocultar' para as do banco.");
  return db.delete(transactions).where(eq(transactions.id, id)).run().changes;
}

export function availableMonths(db: DB): ISOMonth[] {
  return db
    .selectDistinct({ m: sql<string>`substr(${transactions.date}, 1, 7)` })
    .from(transactions)
    .orderBy(desc(sql`substr(${transactions.date}, 1, 7)`))
    .all()
    .map((r) => r.m);
}

export function getTransaction(db: DB, id: string) {
  return db.select().from(transactions).where(eq(transactions.id, id)).get() ?? null;
}
