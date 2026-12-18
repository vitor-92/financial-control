import { describe, expect, it } from "vitest";
import { spendingByCategory, summarize, type ReportTx } from "./cashflow";

const t = (amountCents: number, categoryId: string | null, kind: ReportTx["categoryKind"], group: ReportTx["categoryGroup"] = "estilo", isExcluded = false): ReportTx => ({
  date: "2026-05-10",
  amountCents,
  categoryId,
  categoryKind: kind,
  categoryGroup: group,
  isExcluded,
});

describe("summarize", () => {
  const txs = [
    t(10_000_00, "salario", "income", "renda"),
    t(-3_000_00, "moradia", "expense", "essencial"),
    t(-500_00, "restaurantes", "expense"),
    t(50_00, "restaurantes", "expense"), // refund
    t(-1_000_00, "investimentos", "expense", "financeiro"),
    t(-2_000_00, "pagamento-fatura", "transfer", "transferencia"),
    t(-999_00, "compras", "expense", "estilo", true), // excluded
  ];

  it("separates income, consumption and investments; ignores transfers/excluded", () => {
    expect(summarize(txs)).toEqual({
      incomeCents: 10_000_00,
      expenseCents: 3_450_00,
      investedCents: 1_000_00,
      netCents: 6_550_00,
      savingsRate: 0.655,
    });
  });

  it("nets refunds within the category", () => {
    expect(spendingByCategory(txs).get("restaurantes")).toBe(450_00);
  });
});
