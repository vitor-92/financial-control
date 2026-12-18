import { describe, expect, it } from "vitest";
import { addMonths, daysInMonth, monthsBetween, monthsUntil, toLocalDate } from "./dates";

describe("toLocalDate", () => {
  it("treats UTC midnight as a pure date (no shift to the previous day)", () => {
    expect(toLocalDate("2026-03-05T00:00:00.000Z")).toBe("2026-03-05");
  });
  it("converts real timestamps to São Paulo time", () => {
    expect(toLocalDate("2026-03-05T02:30:00.000Z")).toBe("2026-03-04");
    expect(toLocalDate("2026-03-05T15:00:00.000Z")).toBe("2026-03-05");
  });
});

describe("month math", () => {
  it("adds months across years", () => {
    expect(addMonths("2026-11", 3)).toBe("2027-02");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });
  it("knows leap years", () => {
    expect(daysInMonth("2028-02")).toBe(29);
    expect(daysInMonth("2026-02")).toBe(28);
  });
  it("lists inclusive ranges", () => {
    expect(monthsBetween("2026-11", "2027-01")).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
  it("counts months until a date, rounding partial months up", () => {
    expect(monthsUntil("2026-01-15", "2026-07-15")).toBe(6);
    expect(monthsUntil("2026-01-15", "2026-07-20")).toBe(7);
    expect(monthsUntil("2026-08-01", "2026-07-01")).toBe(0);
  });
});
