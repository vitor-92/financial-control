import { and, eq, gte, inArray, max, notInArray } from "drizzle-orm";
import type { Item, PluggyClient, Transaction as PluggyTransaction } from "pluggy-sdk";
import { addDays, addMonths, monthOf, today } from "@/core/dates";
import type { DB } from "@/db/client";
import { accounts, connections, syncRuns, transactions } from "@/db/schema";
import { institutionFromAccountNames, isAggregatorConnector } from "@/integrations/pluggy/institutions";
import { mapAccount, mapItem, mapTransaction } from "@/integrations/pluggy/mapper";
import { categorize, loadRuleSpecs } from "../categorize";
import { newId, nowIso } from "../ids";
import { getSetting } from "../settings";

export interface SyncReport {
  runId: string;
  status: "success" | "partial" | "error";
  connectionsSynced: number;
  accountsSynced: number;
  transactionsCreated: number;
  transactionsUpdated: number;
  transactionsRemoved: number;
  log: string[];
}

type Trigger = "manual" | "cli" | "connect" | "mcp";

/** Item statuses whose data cannot be trusted to be fresh. */
const BROKEN_STATUSES = new Set(["LOGIN_ERROR", "OUTDATED", "WAITING_USER_INPUT", "WAITING_USER_ACTION"]);

/**
 * Incremental, idempotent pull of every Pluggy Item into SQLite.
 *
 * - Items are listed from Pluggy itself (`GET /v2/items`), so a wiped local DB
 *   recovers every connection on the next sync.
 * - Transactions use the cursor endpoint (`GET /v2/transactions`); the v1
 *   page-based endpoint is deprecated.
 * - Each account re-fetches an overlap window (default 10 days) to catch
 *   PENDING → POSTED transitions. Pending rows that vanish inside the window
 *   are deleted (Pluggy re-issues them with new ids once posted).
 * - User decisions (category set by hand, notes, exclusions, review state)
 *   are never overwritten by a sync.
 */
export async function syncAll(db: DB, client: PluggyClient, opts: { trigger: Trigger; itemIds?: string[] } = { trigger: "manual" }): Promise<SyncReport> {
  const runId = newId();
  const report: SyncReport = {
    runId,
    status: "success",
    connectionsSynced: 0,
    accountsSynced: 0,
    transactionsCreated: 0,
    transactionsUpdated: 0,
    transactionsRemoved: 0,
    log: [],
  };
  db.insert(syncRuns).values({ id: runId, startedAt: nowIso(), status: "running", trigger: opts.trigger }).run();

  try {
    // Which items to sync: the explicit ones, or every item Pluggy lists PLUS every one we already
    // know locally. Listing is not available for every account type (Meu Pluggy accounts cannot
    // list items), so the local connections table is the source of truth when listing fails.
    let listed: Item[] = [];
    let ids: string[];
    if (opts.itemIds?.length) {
      ids = opts.itemIds;
    } else {
      const known = db.select({ id: connections.id }).from(connections).all().map((r) => r.id);
      try {
        listed = await client.fetchAllItems();
      } catch (err) {
        if (known.length === 0) throw err;
        report.log.push(`ℹ Lista de conexões indisponível na Pluggy (${errorMessage(err)}); sincronizando as ${known.length} já conhecidas.`);
      }
      ids = [...new Set([...listed.map((i) => i.id), ...known])];
    }

    for (const id of ids) {
      let item: Item;
      try {
        item = listed.find((i) => i.id === id) ?? (await client.fetchItem(id));
      } catch (err) {
        report.status = "partial";
        report.log.push(`✖ Conexão ${id.slice(0, 8)}…: ${errorMessage(err)}`);
        continue;
      }
      const row = mapItem(item);
      db.insert(connections).values(row).onConflictDoUpdate({ target: connections.id, set: { ...row, updatedAt: nowIso() } }).run();
      report.connectionsSynced++;

      if (BROKEN_STATUSES.has(item.status)) {
        report.status = "partial";
        report.log.push(`⚠ ${item.connector.name}: status ${item.status} — reconecte pela tela Contas. Dados existentes mantidos.`);
      }

      try {
        await syncItemAccounts(db, client, item.id, report);
      } catch (err) {
        report.status = "partial";
        report.log.push(`✖ ${item.connector.name}: ${errorMessage(err)}`);
      }
      nameAggregatorConnection(db, item.id, item.connector.name);
    }
    if (ids.length === 0) report.log.push("Nenhuma conexão encontrada. Conecte um banco na tela Contas.");
  } catch (err) {
    report.status = "error";
    report.log.push(`✖ Falha geral: ${errorMessage(err)}`);
  }

  db.update(syncRuns)
    .set({
      finishedAt: nowIso(),
      status: report.status,
      connectionsSynced: report.connectionsSynced,
      accountsSynced: report.accountsSynced,
      transactionsCreated: report.transactionsCreated,
      transactionsUpdated: report.transactionsUpdated,
      transactionsRemoved: report.transactionsRemoved,
      log: report.log.join("\n"),
    })
    .where(eq(syncRuns.id, runId))
    .run();
  return report;
}

async function syncItemAccounts(db: DB, client: PluggyClient, itemId: string, report: SyncReport) {
  const { results: remoteAccounts } = await client.fetchAccounts(itemId);
  const ruleSpecs = loadRuleSpecs(db);
  const overlapDays = getSetting(db, "syncOverlapDays");
  const initialMonths = getSetting(db, "initialSyncMonths");

  for (const acc of remoteAccounts) {
    const row = mapAccount(acc);
    db.insert(accounts)
      .values(row)
      .onConflictDoUpdate({
        target: accounts.id,
        // name/displayName/isHidden are user-editable: refresh only provider-owned fields
        set: { balanceCents: row.balanceCents, creditLimitCents: row.creditLimitCents, subtype: row.subtype, number: row.number, updatedAt: nowIso() },
      })
      .run();
    report.accountsSynced++;

    const lastDate = db.select({ d: max(transactions.date) }).from(transactions).where(eq(transactions.accountId, acc.id)).get()?.d;
    const dateFrom = lastDate ? addDays(lastDate, -overlapDays) : `${addMonths(monthOf(today()), -initialMonths)}-01`;
    const remote: PluggyTransaction[] = await client.fetchAllTransactions(acc.id, { dateFrom });
    upsertTransactions(db, acc.id, remote, dateFrom, ruleSpecs, report);
    report.log.push(`✔ ${row.name}: ${remote.length} transações desde ${dateFrom}`);
  }
}

export function upsertTransactions(
  db: DB,
  accountId: string,
  remote: readonly PluggyTransaction[],
  windowStart: string,
  ruleSpecs: ReturnType<typeof loadRuleSpecs>,
  report: Pick<SyncReport, "transactionsCreated" | "transactionsUpdated" | "transactionsRemoved">,
) {
  db.transaction((t) => {
    const remoteIds = remote.map((r) => r.id);
    const existing = new Map(
      remoteIds.length
        ? t.select().from(transactions).where(inArray(transactions.id, remoteIds)).all().map((r) => [r.id, r])
        : [],
    );

    for (const raw of remote) {
      const mapped = mapTransaction(raw);
      const current = existing.get(mapped.id);
      if (!current) {
        const cat = categorize(mapped, ruleSpecs);
        t.insert(transactions)
          .values({
            ...mapped,
            description: cat.description ?? mapped.description,
            categoryId: cat.categoryId,
            categorySource: cat.categorySource,
            isExcluded: cat.isExcluded ?? false,
            needsReview: cat.needsReview,
          })
          .run();
        report.transactionsCreated++;
        continue;
      }
      // Provider-owned fields only. Description is kept if a rule/user renamed it.
      const providerPatch = {
        date: mapped.date,
        amountCents: mapped.amountCents,
        status: mapped.status,
        descriptionRaw: mapped.descriptionRaw,
        merchantName: mapped.merchantName,
        pluggyCategoryId: mapped.pluggyCategoryId,
        pluggyCategory: mapped.pluggyCategory,
        installmentNumber: mapped.installmentNumber,
        totalInstallments: mapped.totalInstallments,
      };
      const changed = (Object.keys(providerPatch) as Array<keyof typeof providerPatch>).some((k) => current[k] !== providerPatch[k]);
      if (changed) {
        t.update(transactions).set({ ...providerPatch, updatedAt: nowIso() }).where(eq(transactions.id, mapped.id)).run();
        report.transactionsUpdated++;
      }
    }

    // Pending rows inside the window that Pluggy no longer returns were re-issued as posted.
    const stalePending = t
      .delete(transactions)
      .where(
        and(
          eq(transactions.accountId, accountId),
          eq(transactions.status, "PENDING"),
          gte(transactions.date, windowStart),
          remoteIds.length ? notInArray(transactions.id, remoteIds) : undefined,
        ),
      )
      .run();
    report.transactionsRemoved += stalePending.changes;
  });
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/**
 * Aggregator items (MeuPluggy) all report "MeuPluggy" as their connector; name them after the
 * real bank found in their account names so several of them stay distinguishable.
 * Only fills an empty name — a name the user chose is never replaced.
 */
function nameAggregatorConnection(db: DB, connectionId: string, connectorName: string) {
  if (!isAggregatorConnector(connectorName)) return;
  const current = db.select({ displayName: connections.displayName }).from(connections).where(eq(connections.id, connectionId)).get();
  if (current?.displayName) return;
  const names = db.select({ name: accounts.name }).from(accounts).where(eq(accounts.connectionId, connectionId)).all().map((a) => a.name);
  const identity = institutionFromAccountNames(names);
  if (identity) db.update(connections).set({ displayName: identity.name, updatedAt: nowIso() }).where(eq(connections.id, connectionId)).run();
}
