import { describe, expect, it } from "vitest";
import { computeGoalProgress, monthsToTarget } from "./goals";

describe("computeGoalProgress", () => {
  const base = { targetCents: 12_000_00, savedCents: 3_000_00, today: "2026-06-10", targetDate: "2027-06-10" };

  it("computes the monthly contribution required", () => {
    const p = computeGoalProgress({ ...base, monthlyContributions: [] });
    expect(p.monthsLeft).toBe(12);
    expect(p.requiredMonthlyCents).toBe(750_00);
    expect(p.health).toBe("sem-aportes");
  });

  it("is on track when the recent pace covers the requirement", () => {
    const p = computeGoalProgress({
      ...base,
      monthlyContributions: [
        { month: "2026-04", amountCents: 800_00 },
        { month: "2026-05", amountCents: 800_00 },
        { month: "2026-06", amountCents: 800_00 },
      ],
    });
    expect(p.averageMonthlyCents).toBe(800_00);
    expect(p.health).toBe("no-ritmo");
    expect(p.projectedMonth).toBe("2027-06"); // 9000 / 800 = 11.25 → 12 more monthly deposits
  });

  it("is late when pace is below requirement", () => {
    const p = computeGoalProgress({ ...base, monthlyContributions: [{ month: "2026-06", amountCents: 300_00 }] });
    expect(p.health).toBe("atrasada");
  });

  it("is done when saved ≥ target", () => {
    const p = computeGoalProgress({ ...base, savedCents: 12_500_00, monthlyContributions: [] });
    expect(p.health).toBe("concluida");
    expect(p.progressRatio).toBe(1);
    expect(p.remainingCents).toBe(0);
  });
});

describe("monthsToTarget", () => {
  it("accounts for compound yield", () => {
    const plain = monthsToTarget({ startCents: 0, monthlyCents: 1000_00, targetCents: 24_000_00 });
    const withYield = monthsToTarget({ startCents: 0, monthlyCents: 1000_00, targetCents: 24_000_00, monthlyRate: 0.01 });
    expect(plain).toBe(24);
    expect(withYield!).toBeLessThan(24);
  });
  it("returns null when unreachable", () => {
    expect(monthsToTarget({ startCents: 0, monthlyCents: 0, targetCents: 100 })).toBeNull();
  });
});
