import { describe, expect, it } from "vitest";
import { allocate, formatBRL, parseBRL, toCents } from "./money";

describe("toCents", () => {
  it("rounds float noise correctly", () => {
    expect(toCents(1.005)).toBe(101);
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents(-12.345)).toBe(-1235);
    expect(toCents(19.99)).toBe(1999);
  });
  it("rejects non-finite values", () => {
    expect(() => toCents(Number.NaN)).toThrow();
  });
});

describe("parseBRL", () => {
  it.each([
    ["1.234,56", 123456],
    ["R$ 10", 1000],
    ["-3,5", -350],
    ["1234.56", 123456],
    ["1.234.567", 123456700],
    ["0,01", 1],
  ])("%s → %i", (input, cents) => expect(parseBRL(input)).toBe(cents));

  it("rejects garbage", () => {
    expect(() => parseBRL("abc")).toThrow();
    expect(() => parseBRL("")).toThrow();
  });
});

describe("allocate", () => {
  it("splits without losing cents", () => {
    const parts = allocate(1000, 3);
    expect(parts).toEqual([334, 333, 333]);
    expect(parts.reduce((a, b) => a + b)).toBe(1000);
  });
  it("handles negatives", () => {
    expect(allocate(-1000, 3).reduce((a, b) => a + b)).toBe(-1000);
  });
});

describe("formatBRL", () => {
  it("formats in pt-BR", () => {
    expect(formatBRL(123456).replace(/\s/g, " ")).toBe("R$ 1.234,56");
    expect(formatBRL(500, { signed: true })).toMatch(/^\+R\$/);
  });
});
