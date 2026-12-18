import { describe, expect, it } from "vitest";
import { analyzeSplit, computeSafeToSpend } from "./planner";

describe("analyzeSplit", () => {
  it("compares actual vs 50/30/20 and produces insights", () => {
    const a = analyzeSplit({ monthlyIncomeCents: 10_000_00, spentByGroup: { essencial: 6_000_00, estilo: 2_000_00, financeiro: 500_00 } });
    expect(a.lines.find((l) => l.group === "essencial")?.deltaCents).toBe(1_000_00);
    expect(a.unallocatedCents).toBe(1_500_00);
    expect(a.insights.some((i) => i.includes("essenciais"))).toBe(true);
  });
  it("handles zero income gracefully", () => {
    const a = analyzeSplit({ monthlyIncomeCents: 0, spentByGroup: { essencial: 100, estilo: 0, financeiro: 0 } });
    expect(a.insights[0]).toMatch(/Sem renda/);
  });
});

describe("computeSafeToSpend", () => {
  it("subtracts spending, bills and planned savings from income", () => {
    const s = computeSafeToSpend({
      expectedIncomeCents: 8_000_00,
      receivedIncomeCents: 8_200_00,
      spentCents: 3_000_00,
      upcomingBillsCents: 1_200_00,
      plannedSavingsCents: 1_000_00,
    });
    expect(s.safeToSpendCents).toBe(3_000_00);
    expect(s.incomeBasisCents).toBe(8_200_00);
  });
});
