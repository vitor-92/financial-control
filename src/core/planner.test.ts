import { describe, expect, it } from "vitest";
import { analyzeSplit, computeSafeToSpend, emergencyReserve } from "./planner";

describe("analyzeSplit", () => {
  it("compares actual vs 50/30/20 and produces insights", () => {
    const a = analyzeSplit({ monthlyIncomeCents: 10_000_00, spentByGroup: { essencial: 6_000_00, estilo: 2_000_00, financeiro: 500_00 } });
    expect(a.lines.find((l) => l.group === "essencial")?.deltaCents).toBe(1_000_00);
    expect(a.unallocatedCents).toBe(1_500_00);
    expect(a.insights.some((i) => i.includes("essenciais"))).toBe(true);
  });
  it("lines add up to the income: leftovers count as savings", () => {
    const a = analyzeSplit({ monthlyIncomeCents: 22_961_89, spentByGroup: { essencial: 5_952_40, estilo: 12_858_22, financeiro: 2_453_93 } });
    expect(a.lines.reduce((s, l) => s + l.actualCents, 0)).toBe(22_961_89);
    expect(a.lines.map((l) => Math.round(l.actualRatio * 100))).toEqual([26, 56, 18]);
    expect(a.insights.join(" ")).toContain("26 pontos acima");
    expect(a.insights.join(" ")).toContain("Sobram 18%");
  });
  it("says so when spending exceeds the income", () => {
    const a = analyzeSplit({ monthlyIncomeCents: 1_000_00, spentByGroup: { essencial: 800_00, estilo: 400_00, financeiro: 0 } });
    expect(a.unallocatedCents).toBe(-200_00);
    expect(a.insights.join(" ")).toContain("vermelho");
  });
  it("handles zero income gracefully", () => {
    const a = analyzeSplit({ monthlyIncomeCents: 0, spentByGroup: { essencial: 100, estilo: 0, financeiro: 0 } });
    expect(a.insights[0]).toMatch(/Sem renda/);
  });
});

describe("emergencyReserve", () => {
  it("uses essential spending when no recurring bill was detected", () => {
    expect(emergencyReserve({ essentialMonthlyCents: 5_952_40, fixedMonthlyCents: 0 })).toEqual({ monthlyBaseCents: 5_952_40, targetCents: 35_714_40 });
  });
  it("uses the recurring cost when it is higher, and never goes negative", () => {
    expect(emergencyReserve({ essentialMonthlyCents: 1_000_00, fixedMonthlyCents: 2_000_00 }).targetCents).toBe(12_000_00);
    expect(emergencyReserve({ essentialMonthlyCents: -5, fixedMonthlyCents: 0 }).targetCents).toBe(0);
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
