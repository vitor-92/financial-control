import { asc } from "drizzle-orm";
import { spendingByCategory, spendingByGroup, summarize, summarizeByMonth } from "@/core/cashflow";
import { CARD_BILL_CATEGORY } from "@/core/categories";
import { addMonths, diffDays, monthOf, monthRange, monthsBetween, today as todayFn, type ISOMonth } from "@/core/dates";
import { analyzeSplit, computeSafeToSpend, emergencyReserve } from "@/core/planner";
import { detectRecurring, monthlyEquivalent, type RecurringSeries } from "@/core/recurring";
import type { DB } from "@/db/client";
import { categories, type Category } from "@/db/schema";
import { listAccounts, netWorth } from "./accounts";
import { listBudgets } from "./budgets";
import { listGoals, plannedMonthlySavings } from "./goals";
import { getSetting } from "./settings";
import type { AccountFilter } from "./scope";
import { countNeedsReview, reportTransactions } from "./transactions";

/**
 * Read models that combine several domain calculations. Shared verbatim by the
 * web UI and the MCP server, so the agent and the user always see the same numbers.
 *
 * Account scope: views of what *happened* (cash flow, categories, recurring, net worth,
 * review queue) accept an `AccountFilter`. Plans (budgets, goals, 50/30/20, safe-to-spend)
 * are household-wide by design and always read every visible account.
 */

export function categoryIndex(db: DB): Map<string, Category> {
  return new Map(db.select().from(categories).orderBy(asc(categories.sortOrder)).all().map((c) => [c.id, c]));
}

export function cashflowSeries(db: DB, endMonth: ISOMonth, months = 6, filter?: AccountFilter) {
  const start = addMonths(endMonth, -(months - 1));
  const txs = reportTransactions(db, monthRange(start).start, monthRange(endMonth).end, filter);
  return summarizeByMonth(txs, monthsBetween(start, endMonth));
}

export function categoryBreakdown(db: DB, month: ISOMonth, filter?: AccountFilter) {
  const txs = reportTransactions(db, monthRange(month).start, monthRange(month).end, filter);
  const prevMonth = addMonths(month, -1);
  const prev = spendingByCategory(reportTransactions(db, monthRange(prevMonth).start, monthRange(prevMonth).end, filter));
  const cats = categoryIndex(db);
  const total = [...spendingByCategory(txs).values()].reduce((a, b) => a + Math.max(0, b), 0);
  return [...spendingByCategory(txs).entries()]
    .filter(([, cents]) => cents > 0)
    .map(([categoryId, cents]) => ({
      categoryId,
      name: cats.get(categoryId)?.name ?? "Sem categoria",
      color: cats.get(categoryId)?.color ?? "#9ca3af",
      icon: cats.get(categoryId)?.icon ?? "circle-help",
      group: cats.get(categoryId)?.group ?? "estilo",
      spentCents: cents,
      share: total > 0 ? cents / total : 0,
      previousCents: prev.get(categoryId) ?? 0,
    }))
    .sort((a, b) => b.spentCents - a.spentCents);
}

/**
 * One row per visible account in scope: balance + this month's flows (same semantics as the
 * consolidated summary, so the rows add up to it). Grouped by institution by the caller.
 */
export function accountBreakdown(db: DB, month: ISOMonth, filter?: AccountFilter) {
  const txs = reportTransactions(db, monthRange(month).start, monthRange(month).end, filter);
  const byAccount = new Map<string, typeof txs>();
  for (const t of txs) byAccount.set(t.accountId, [...(byAccount.get(t.accountId) ?? []), t]);
  const ids = filter?.accountIds;
  return listAccounts(db)
    .filter(({ account }) => ids == null || ids.includes(account.id))
    .map(({ account, connection }) => ({ account, connection, summary: summarize(byAccount.get(account.id) ?? []) }));
}

export type AccountBreakdownRow = ReturnType<typeof accountBreakdown>[number];

export function recurringSeries(db: DB, today = todayFn(), filter?: AccountFilter): RecurringSeries[] {
  const from = `${addMonths(monthOf(today), -13)}-01`;
  return detectRecurring(reportTransactions(db, from, today, filter).filter((t) => !t.isExcluded && t.categoryKind !== "transfer"), today);
}

/** Average monthly income over the last 3 closed months (or the user's explicit setting). */
export function expectedMonthlyIncome(db: DB, month: ISOMonth): number {
  const explicit = getSetting(db, "expectedMonthlyIncomeCents");
  if (explicit > 0) return explicit;
  const series = cashflowSeries(db, addMonths(month, -1), 3).filter((m) => m.incomeCents > 0);
  if (series.length === 0) return 0;
  return Math.round(series.reduce((s, m) => s + m.incomeCents, 0) / series.length);
}

export function planningSnapshot(db: DB, month: ISOMonth, today = todayFn()) {
  // 50/30/20 over the last 3 closed months gives a stable picture.
  const from = addMonths(month, -3);
  const to = addMonths(month, -1);
  const txs = reportTransactions(db, monthRange(from).start, monthRange(to).end);
  const byGroup = spendingByGroup(txs);
  const income = Math.round(summarize(txs).incomeCents / 3);
  const split = analyzeSplit({
    monthlyIncomeCents: income,
    spentByGroup: { essencial: Math.round(byGroup.essencial / 3), estilo: Math.round(byGroup.estilo / 3), financeiro: Math.round(byGroup.financeiro / 3) },
    target: getSetting(db, "splitTarget"),
  });

  const monthTxs = reportTransactions(db, monthRange(month).start, monthRange(month).end);
  const current = summarize(monthTxs);
  const recurring = recurringSeries(db, today);
  const isCurrentMonth = monthOf(today) === month;
  const upcoming = recurring.filter(
    (r) => r.isActive && r.direction === "out" && monthOf(r.nextDate) === month && (!isCurrentMonth || diffDays(r.nextDate, today) >= 0),
  );
  const goals = listGoals(db, { today });
  const safe = computeSafeToSpend({
    expectedIncomeCents: expectedMonthlyIncome(db, month),
    receivedIncomeCents: current.incomeCents,
    spentCents: current.expenseCents,
    upcomingBillsCents: 0 - upcoming.reduce((s, r) => s + r.averageAmountCents, 0),
    plannedSavingsCents: plannedMonthlySavings(goals),
  });
  const fixedMonthlyCents = 0 - recurring.filter((r) => r.isActive && r.direction === "out").reduce((s, r) => s + monthlyEquivalent(r), 0);
  const reserve = emergencyReserve({ essentialMonthlyCents: Math.round(byGroup.essencial / 3), fixedMonthlyCents });

  // Card bills are transfers because the purchases are counted on the card. Without a card
  // account those purchases are nowhere, so the user must know spending is understated.
  const hasCard = listAccounts(db).some(({ account }) => account.type === "CREDIT");
  const unseenCardCents = hasCard ? 0 : 0 - Math.round(txs.filter((t) => t.categoryId === CARD_BILL_CATEGORY && !t.isExcluded).reduce((s, t) => s + t.amountCents, 0) / 3);
  return { split, safe, upcoming, fixedMonthlyCents, reserve, unseenCardCents, averageIncomeCents: income };
}

export function dashboard(db: DB, month: ISOMonth, today = todayFn(), filter?: AccountFilter) {
  const txs = reportTransactions(db, monthRange(month).start, monthRange(month).end, filter);
  return {
    month,
    /** Scoped to `filter`. */
    summary: summarize(txs),
    series: cashflowSeries(db, month, 6, filter),
    categories: categoryBreakdown(db, month, filter),
    netWorth: netWorth(db, filter),
    accounts: accountBreakdown(db, month, filter),
    reviewCount: countNeedsReview(db, filter),
    /** Always consolidated (household plan). */
    budgets: listBudgets(db, month, today),
    goals: listGoals(db, { today }),
    planning: planningSnapshot(db, month, today),
  };
}
