/**
 * One-screen health report of the local database. Used by humans
 * (`npm run db:status`), by the SessionStart hook and by the sync skill.
 * Prints counts only — never transaction contents.
 */
import { count, desc, eq, max, min } from "drizzle-orm";
import { db as getDb } from "@/db/client";
import { accounts, budgets, connections, goals, rules, syncRuns, transactions } from "@/db/schema";
import { databasePath } from "@/lib/env";

const db = getDb();
const n = (t: typeof connections | typeof accounts | typeof transactions | typeof rules | typeof budgets | typeof goals) =>
  db.select({ n: count() }).from(t).get()?.n ?? 0;
const range = db.select({ from: min(transactions.date), to: max(transactions.date) }).from(transactions).get();
const review = db.select({ n: count() }).from(transactions).where(eq(transactions.needsReview, true)).get()?.n ?? 0;
const last = db.select().from(syncRuns).orderBy(desc(syncRuns.startedAt)).limit(1).get();
const broken = db.select().from(connections).all().filter((c) => !["UPDATED", "UPDATING"].includes(c.status));

const report = {
  database: databasePath(),
  connections: n(connections),
  brokenConnections: broken.map((c) => `${c.connectorName}: ${c.status}`),
  accounts: n(accounts),
  transactions: n(transactions),
  dateRange: range?.from ? `${range.from} → ${range.to}` : null,
  awaitingReview: review,
  rules: n(rules),
  budgets: n(budgets),
  goals: n(goals),
  lastSync: last ? `${last.startedAt} (${last.status}, +${last.transactionsCreated})` : null,
};

if (process.argv.includes("--json")) console.log(JSON.stringify(report));
else for (const [k, v] of Object.entries(report)) console.log(`${k.padEnd(18)} ${Array.isArray(v) ? v.join("; ") || "—" : (v ?? "—")}`);
