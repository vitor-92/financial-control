import type { CategoryGroup, CategoryKind } from "@/db/schema";
import { monthOf, type ISODate, type ISOMonth } from "./dates";
import type { Cents } from "./money";

/** Minimal, already-joined view of a transaction for reporting. */
export interface ReportTx {
  date: ISODate;
  amountCents: Cents;
  categoryId: string | null;
  categoryKind: CategoryKind | null;
  categoryGroup: CategoryGroup | null;
  isExcluded: boolean;
}

export interface CashflowSummary {
  incomeCents: Cents;
  /** Consumption spending (excludes transfers and investment contributions), positive. */
  expenseCents: Cents;
  /** Money moved into investments, positive. */
  investedCents: Cents;
  netCents: Cents;
  /** (income − expenses) / income; null when there is no income. */
  savingsRate: number | null;
}

export const INVESTMENT_CATEGORY = "investimentos";

/**
 * Reporting semantics (shared by dashboard, reports and the MCP server):
 *  - excluded transactions and `transfer`-kind categories never count;
 *  - an expense-category inflow is a refund and nets against spending;
 *  - investment contributions are savings, not consumption.
 */
export function classify(tx: ReportTx): "income" | "expense" | "invested" | "ignored" {
  if (tx.isExcluded || tx.categoryKind === "transfer") return "ignored";
  if (tx.categoryId === INVESTMENT_CATEGORY) return "invested";
  if (tx.categoryKind === "income") return "income";
  if (tx.categoryKind === "expense") return "expense";
  return tx.amountCents >= 0 ? "income" : "expense"; // uncategorized
}

export function summarize(txs: readonly ReportTx[]): CashflowSummary {
  let income = 0;
  let expense = 0;
  let invested = 0;
  for (const tx of txs) {
    switch (classify(tx)) {
      case "income":
        income += tx.amountCents;
        break;
      case "expense":
        expense -= tx.amountCents;
        break;
      case "invested":
        invested -= tx.amountCents;
        break;
    }
  }
  return {
    incomeCents: income,
    expenseCents: expense,
    investedCents: invested,
    netCents: income - expense,
    savingsRate: income > 0 ? (income - expense) / income : null,
  };
}

export function summarizeByMonth(txs: readonly ReportTx[], months: readonly ISOMonth[]): Array<CashflowSummary & { month: ISOMonth }> {
  const buckets = new Map<ISOMonth, ReportTx[]>(months.map((m) => [m, []]));
  for (const tx of txs) buckets.get(monthOf(tx.date))?.push(tx);
  return months.map((month) => ({ month, ...summarize(buckets.get(month) ?? []) }));
}

/** Net spending per category (positive = spent), only for expense-like categories. */
export function spendingByCategory(txs: readonly ReportTx[]): Map<string, Cents> {
  const out = new Map<string, Cents>();
  for (const tx of txs) {
    if (classify(tx) !== "expense") continue;
    const key = tx.categoryId ?? "sem-categoria";
    out.set(key, (out.get(key) ?? 0) - tx.amountCents);
  }
  return out;
}

export function spendingByGroup(txs: readonly ReportTx[]): Record<CategoryGroup, Cents> {
  const out: Record<CategoryGroup, Cents> = { renda: 0, essencial: 0, estilo: 0, financeiro: 0, transferencia: 0 };
  for (const tx of txs) {
    const c = classify(tx);
    if (c !== "expense" && c !== "invested") continue;
    out[tx.categoryGroup ?? "estilo"] -= tx.amountCents;
  }
  return out;
}
