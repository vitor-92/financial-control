import { describe, expect, it } from "vitest";
import { canBecomeRule, commandFromModel, commandMatches, ruleFromCommand, type ModelCommand } from "./categorization-command";

const known = new Set(["dividas", "pix-terceiros", "salario", "outros"]);
const raw: ModelCommand = {
  understood: true,
  reason: null,
  summary: "Saídas de R$ 2.600 → Empréstimos e financiamentos",
  text: null,
  matchType: "contains",
  direction: "out",
  minAmount: 2600,
  maxAmount: 2600,
  currentCategoryId: null,
  targetCategoryId: "dividas",
  newCategoryName: null,
  newCategoryGroup: null,
  applyToFuture: true,
};

describe("commandFromModel", () => {
  it("converts reais to cents and keeps a known target", () => {
    const r = commandFromModel(raw, known);
    expect(r.ok && r.command.filter.minAmountCents).toBe(260000);
    expect(r.ok && r.command.target).toEqual({ categoryId: "dividas" });
    expect(r.ok && r.command.applyToFuture).toBe(true);
  });
  it("normalizes negative and swapped amounts", () => {
    const r = commandFromModel({ ...raw, minAmount: -2700.5, maxAmount: 2500 }, known);
    expect(r.ok && [r.command.filter.minAmountCents, r.command.filter.maxAmountCents]).toEqual([250000, 270050]);
  });
  it("rejects what the model did not understand, with its reason", () => {
    expect(commandFromModel({ ...raw, understood: false, reason: "Faltou o valor." }, known)).toEqual({ ok: false, error: "Faltou o valor." });
  });
  it("rejects commands that would match everything", () => {
    const r = commandFromModel({ ...raw, minAmount: null, maxAmount: null, text: "  " }, known);
    expect(r.ok).toBe(false);
  });
  it("creates a new category when the target is unknown but named", () => {
    const r = commandFromModel({ ...raw, targetCategoryId: "carro-inexistente", newCategoryName: " Financiamento do carro ", newCategoryGroup: "financeiro" }, known);
    expect(r.ok && r.command.target).toEqual({ newCategory: { name: "Financiamento do carro", group: "financeiro" } });
  });
  it("defaults a new category's group by direction", () => {
    const r = commandFromModel({ ...raw, direction: "in", targetCategoryId: null, newCategoryName: "Freela" }, known);
    expect(r.ok && r.command.target).toEqual({ newCategory: { name: "Freela", group: "renda" } });
  });
  it("fails without any target", () => {
    expect(commandFromModel({ ...raw, targetCategoryId: null }, known).ok).toBe(false);
  });
  it("drops an unknown current category and refuses a no-op move", () => {
    const r = commandFromModel({ ...raw, currentCategoryId: "nao-existe" }, known);
    expect(r.ok && r.command.filter.currentCategoryId).toBeNull();
    expect(commandFromModel({ ...raw, currentCategoryId: "dividas" }, known).ok).toBe(false);
  });
  it("never promises a future rule for category-only filters", () => {
    const r = commandFromModel({ ...raw, minAmount: null, maxAmount: null, currentCategoryId: "pix-terceiros" }, known);
    expect(r.ok && r.command.applyToFuture).toBe(false);
  });
});

describe("commandMatches", () => {
  const filter = { text: null, matchType: "contains" as const, direction: "out" as const, minAmountCents: 260000, maxAmountCents: 260000, currentCategoryId: null };
  const tx = { description: "Pix enviado|Banco", amountCents: -260000, accountId: "a", categoryId: "pix-terceiros" };
  it("matches by exact amount and direction", () => {
    expect(commandMatches(filter, tx)).toBe(true);
    expect(commandMatches(filter, { ...tx, amountCents: 260000 })).toBe(false);
    expect(commandMatches(filter, { ...tx, amountCents: -259999 })).toBe(false);
  });
  it("narrows by current category", () => {
    expect(commandMatches({ ...filter, currentCategoryId: "outros" }, tx)).toBe(false);
  });
  it("supports category-only filters with direction", () => {
    const only = { ...filter, minAmountCents: null, maxAmountCents: null, currentCategoryId: "pix-terceiros" };
    expect(canBecomeRule(only)).toBe(false);
    expect(commandMatches(only, tx)).toBe(true);
    expect(commandMatches(only, { ...tx, amountCents: 100 })).toBe(false);
  });
  it("still applies the amount when a current category is also given", () => {
    const both = { ...filter, currentCategoryId: "pix-terceiros" };
    expect(commandMatches(both, tx)).toBe(true);
    expect(commandMatches(both, { ...tx, amountCents: -1 })).toBe(false);
  });
  it("matches text accent-insensitively", () => {
    expect(commandMatches({ ...filter, text: "BANCO", minAmountCents: null, maxAmountCents: null }, tx)).toBe(true);
  });
});

describe("ruleFromCommand", () => {
  it("builds a high-priority rule with a readable name", () => {
    const filter = { text: "financiamento", matchType: "contains" as const, direction: "out" as const, minAmountCents: 260000, maxAmountCents: 260000, currentCategoryId: null };
    const rule = ruleFromCommand(filter, "dividas", "Empréstimos");
    expect(rule).toMatchObject({ pattern: "financiamento", minAmountCents: 260000, setCategoryId: "dividas", priority: 50 });
    expect(rule?.name).toContain("financiamento");
    expect(rule?.name).toContain("2.600,00");
  });
  it("refuses a rule broader than the preview (current category can't be expressed)", () => {
    const filter = { text: null, matchType: "contains" as const, direction: "out" as const, minAmountCents: 100_00, maxAmountCents: 100_00, currentCategoryId: "pix-terceiros" };
    expect(ruleFromCommand(filter, "moradia", "Moradia")).toBeNull();
    const r = commandFromModel({ ...raw, minAmount: 100, maxAmount: 100, currentCategoryId: "pix-terceiros" }, known);
    expect(r.ok && r.command.applyToFuture).toBe(false);
  });
  it("returns null when no text/amount condition exists", () => {
    expect(ruleFromCommand({ text: null, matchType: "contains", direction: "any", minAmountCents: null, maxAmountCents: null, currentCategoryId: "x" }, "y", "Y")).toBeNull();
  });
});
