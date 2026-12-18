import { describe, expect, it } from "vitest";
import { detectRecurring, monthlyEquivalent, type RecurringCandidateTx } from "./recurring";

let n = 0;
const tx = (date: string, amountCents: number, description: string, extra: Partial<RecurringCandidateTx> = {}): RecurringCandidateTx => ({
  id: `t${n++}`,
  date,
  amountCents,
  description,
  ...extra,
});

describe("detectRecurring", () => {
  it("finds a monthly subscription and predicts the next charge", () => {
    const series = detectRecurring(
      [
        tx("2026-01-08", -5590, "NETFLIX.COM"),
        tx("2026-02-08", -5590, "NETFLIX.COM"),
        tx("2026-03-09", -5590, "NETFLIX.COM"),
        tx("2026-04-08", -5590, "NETFLIX.COM"),
      ],
      "2026-04-20",
    );
    expect(series).toHaveLength(1);
    expect(series[0]).toMatchObject({ cadence: "mensal", direction: "out", averageAmountCents: -5590, nextDate: "2026-05-08", isActive: true });
  });

  it("detects salary as an inbound series", () => {
    const series = detectRecurring(
      ["2026-01-05", "2026-02-05", "2026-03-05"].map((d) => tx(d, 8_000_00, "TED SALARIO ACME LTDA")),
      "2026-03-10",
    );
    expect(series[0]?.direction).toBe("in");
  });

  it("ignores irregular merchants", () => {
    const series = detectRecurring(
      [tx("2026-01-02", -3000, "PADARIA"), tx("2026-01-05", -1200, "PADARIA"), tx("2026-02-20", -9000, "PADARIA"), tx("2026-02-21", -500, "PADARIA")],
      "2026-03-01",
    );
    expect(series).toHaveLength(0);
  });

  it("excludes installment purchases", () => {
    const series = detectRecurring(
      ["2026-01-10", "2026-02-10", "2026-03-10"].map((d) => tx(d, -30000, "LOJA TV", { totalInstallments: 10 })),
      "2026-03-15",
    );
    expect(series).toHaveLength(0);
  });

  it("marks series that stopped as inactive", () => {
    const series = detectRecurring(
      ["2025-06-01", "2025-07-01", "2025-08-01"].map((d) => tx(d, -2990, "SPOTIFY")),
      "2026-03-01",
    );
    expect(series[0]?.isActive).toBe(false);
  });
});

describe("monthlyEquivalent", () => {
  it("normalizes annual and weekly", () => {
    expect(monthlyEquivalent({ cadence: "anual", averageAmountCents: -120_00 })).toBe(-10_00);
    expect(monthlyEquivalent({ cadence: "semanal", averageAmountCents: -100_00 })).toBe(-433_33);
  });
});
