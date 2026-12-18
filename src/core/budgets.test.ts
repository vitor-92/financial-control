import { describe, expect, it } from "vitest";
import { computeBudgetStatus, computeCarryover, suggestBudget } from "./budgets";

describe("computeBudgetStatus", () => {
  it("flags overspending", () => {
    const s = computeBudgetStatus({ month: "2026-05", today: "2026-05-31", limitCents: 100_00, spentCents: 120_00 });
    expect(s.health).toBe("estourado");
    expect(s.remainingCents).toBe(-20_00);
  });
  it("warns when the pace projects an overrun", () => {
    // Day 10 of 31, already spent 60% → projected ~186%
    const s = computeBudgetStatus({ month: "2026-05", today: "2026-05-10", limitCents: 1000_00, spentCents: 600_00 });
    expect(s.health).toBe("atencao");
    expect(s.projectedCents).toBeGreaterThan(1000_00);
  });
  it("is ok when on pace", () => {
    const s = computeBudgetStatus({ month: "2026-05", today: "2026-05-15", limitCents: 1000_00, spentCents: 400_00 });
    expect(s.health).toBe("ok");
    expect(s.dailyAllowanceCents).toBe(Math.floor(600_00 / 17));
  });
  it("adds carryover to the available amount", () => {
    const s = computeBudgetStatus({ month: "2026-05", today: "2026-05-15", limitCents: 500_00, spentCents: 0, carryoverCents: 200_00 });
    expect(s.availableCents).toBe(700_00);
  });
  it("treats future months as not started", () => {
    const s = computeBudgetStatus({ month: "2026-06", today: "2026-05-15", limitCents: 300_00, spentCents: 0 });
    expect(s.elapsedRatio).toBe(0);
    expect(s.dailyAllowanceCents).toBe(Math.floor(300_00 / 30));
  });
});

describe("computeCarryover", () => {
  it("accumulates savings and debts across months", () => {
    expect(
      computeCarryover([
        { limitCents: 500_00, spentCents: 400_00 },
        { limitCents: 500_00, spentCents: 650_00 },
      ]),
    ).toBe(-50_00);
  });
});

describe("suggestBudget", () => {
  it("uses the median rounded up to R$10", () => {
    expect(suggestBudget([812_34, 950_00, 700_10])).toBe(820_00);
    expect(suggestBudget([])).toBe(0);
  });
});
