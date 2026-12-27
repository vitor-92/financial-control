import { describe, expect, it } from "vitest";
import { addMonths, fold, formatBRL, formatDate, formatDay, formatInput, formatMonth, formatMonthShort, percent } from "./format";

const text = (value: string) => value.replace(/\s/g, " ");

describe("money", () => {
  it("formats cents", () => {
    expect(text(formatBRL(1_234_56))).toBe("R$ 1.234,56");
    expect(text(formatBRL(-45_90))).toBe("-R$ 45,90");
    expect(text(formatBRL(-0))).toBe("R$ 0,00");
    expect(text(formatBRL(10_00, { signed: true }))).toBe("+R$ 10,00");
    expect(text(formatBRL(0, { signed: true }))).toBe("R$ 0,00");
    expect(formatInput(1_234_56)).toBe("1.234,56");
  });

  it("formats ratios", () => {
    expect(percent(0.275)).toBe("28%");
    expect(percent(null)).toBe("—");
  });
});

describe("dates", () => {
  it("adds months across years", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-05", -17)).toBe("2024-12");
  });

  it("never shifts a day by time zone", () => {
    expect(formatMonth("2026-03")).toBe("Março de 2026");
    expect(formatMonthShort("2026-01")).toBe("jan");
    expect(formatDay("2026-03-01")).toContain("01");
    expect(formatDate("2026-03-01")).toBe("01/03/2026");
  });
});

it("searches without accents", () => {
  expect(fold("Itaú Previdência")).toBe("itau previdencia");
});
