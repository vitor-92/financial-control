import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { accounts, connections, syncRuns } from "@/db/schema";
import { newId, nowIso } from "./ids";
import type { AccountFilter } from "./scope";

export function listAccounts(db: DB, opts: { includeHidden?: boolean } = {}) {
  return db
    .select({ account: accounts, connection: connections })
    .from(accounts)
    .leftJoin(connections, eq(connections.id, accounts.connectionId))
    .where(opts.includeHidden ? undefined : eq(accounts.isHidden, false))
    .orderBy(asc(accounts.type), asc(accounts.name))
    .all();
}

export function listConnections(db: DB) {
  return db.select().from(connections).orderBy(asc(connections.connectorName)).all();
}

/**
 * Net worth = assets (bank/cash/investment balances) − liabilities (credit-card debt).
 * Credit-card balances are stored as the positive amount owed.
 */
export function netWorth(db: DB, filter?: AccountFilter) {
  const ids = filter?.accountIds;
  const rows = listAccounts(db).filter((r) => r.account.includeInNetWorth && (ids == null || ids.includes(r.account.id)));
  let assets = 0;
  let liabilities = 0;
  for (const { account } of rows) {
    if (account.type === "CREDIT") liabilities += account.balanceCents;
    else assets += account.balanceCents;
  }
  return { assetsCents: assets, liabilitiesCents: liabilities, netWorthCents: assets - liabilities };
}

export const manualAccountSchema = z.object({
  name: z.string().min(1).max(80),
  type: z.enum(["BANK", "CASH", "INVESTMENT", "CREDIT"]),
  balanceCents: z.number().int().default(0),
});

export function createManualAccount(db: DB, input: z.input<typeof manualAccountSchema>) {
  const v = manualAccountSchema.parse(input);
  const id = newId();
  db.insert(accounts).values({ id, source: "manual", ...v }).run();
  return id;
}

export function updateAccount(db: DB, id: string, patch: { displayName?: string | null; isHidden?: boolean; includeInNetWorth?: boolean; balanceCents?: number }) {
  const row = db.select().from(accounts).where(eq(accounts.id, id)).get();
  if (!row) throw new Error("Conta não encontrada");
  if (patch.balanceCents != null && row.source !== "manual") throw new Error("O saldo de contas conectadas vem do banco.");
  return db.update(accounts).set({ ...patch, updatedAt: nowIso() }).where(eq(accounts.id, id)).run().changes;
}

/** Nickname for an institution connection; empty restores the default (derived/connector name). */
export function renameConnection(db: DB, id: string, name: string | null) {
  const value = name?.trim().slice(0, 60) || null;
  return db.update(connections).set({ displayName: value, updatedAt: nowIso() }).where(eq(connections.id, id)).run().changes;
}

export function removeConnection(db: DB, connectionId: string) {
  return db.delete(connections).where(eq(connections.id, connectionId)).run().changes;
}

export function lastSyncRun(db: DB) {
  return db.select().from(syncRuns).orderBy(desc(syncRuns.startedAt)).limit(1).get() ?? null;
}

export function recentSyncRuns(db: DB, limit = 10) {
  return db.select().from(syncRuns).orderBy(desc(syncRuns.startedAt)).limit(limit).all();
}
