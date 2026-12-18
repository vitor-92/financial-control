import { describe, expect, it } from "vitest";
import { applyRules, hasNonTextCondition, ruleMatches, suggestPattern, type RuleSpec } from "./rules";

const base: RuleSpec = {
  id: "r1",
  priority: 100,
  enabled: true,
  matchType: "contains",
  pattern: "ifood",
  direction: "any",
  minAmountCents: null,
  maxAmountCents: null,
  accountId: null,
  setCategoryId: "restaurantes",
  setDescription: null,
  setExcluded: null,
};
const tx = { description: "PAG*IFOOD 23/11", amountCents: -4590, accountId: "acc1" };

describe("ruleMatches", () => {
  it("matches case- and accent-insensitively", () => {
    expect(ruleMatches({ ...base, pattern: "IFÓOD" }, tx)).toBe(true);
  });
  it("respects direction and amount bounds", () => {
    expect(ruleMatches({ ...base, direction: "in" }, tx)).toBe(false);
    expect(ruleMatches({ ...base, minAmountCents: 5000 }, tx)).toBe(false);
    expect(ruleMatches({ ...base, maxAmountCents: 5000 }, tx)).toBe(true);
  });
  it("scopes to an account", () => {
    expect(ruleMatches({ ...base, accountId: "other" }, tx)).toBe(false);
  });
  it("never throws on an invalid regex", () => {
    expect(ruleMatches({ ...base, matchType: "regex", pattern: "([" }, tx)).toBe(false);
  });
  it("supports regex", () => {
    expect(ruleMatches({ ...base, matchType: "regex", pattern: "^pag\\*if" }, tx)).toBe(true);
  });
  it("ignores disabled rules", () => {
    expect(ruleMatches({ ...base, enabled: false }, tx)).toBe(false);
  });
});

describe("applyRules", () => {
  it("lets the lowest priority win deterministically", () => {
    const rules: RuleSpec[] = [
      { ...base, id: "b", priority: 50, setCategoryId: "lazer" },
      { ...base, id: "a", priority: 10, setCategoryId: "restaurantes", setDescription: "iFood" },
    ];
    expect(applyRules(tx, rules)).toEqual({ ruleId: "a", categoryId: "restaurantes", description: "iFood" });
  });
  it("returns null when nothing matches", () => {
    expect(applyRules({ ...tx, description: "UBER" }, [base])).toBeNull();
  });
});

describe("suggestPattern", () => {
  it("extracts the merchant from noisy bank descriptions", () => {
    expect(suggestPattern({ description: "PAG*IFOOD 23/11 SAO PAULO" })).toBe("ifood");
    expect(suggestPattern({ description: "NETFLIX.COM", merchantName: "Netflix" })).toBe("netflix");
  });
});

describe("rules without a text pattern", () => {
  it("match by amount alone (e.g. every R$ 2.600 debit)", () => {
    const rule = { ...base, pattern: "", direction: "out" as const, minAmountCents: 260000, maxAmountCents: 260000 };
    expect(ruleMatches(rule, { description: "Pix enviado|Banco X", amountCents: -260000, accountId: "a" })).toBe(true);
    expect(ruleMatches(rule, { description: "Pix enviado|Banco X", amountCents: -260001, accountId: "a" })).toBe(false);
    expect(ruleMatches(rule, { description: "Recebido", amountCents: 260000, accountId: "a" })).toBe(false);
  });
  it("never match everything when nothing narrows them", () => {
    expect(ruleMatches({ ...base, pattern: "" }, tx)).toBe(false);
    expect(ruleMatches({ ...base, pattern: "  ", direction: "out" }, tx)).toBe(false);
  });
  it("hasNonTextCondition ignores direction alone", () => {
    expect(hasNonTextCondition({ direction: "out", minAmountCents: null, maxAmountCents: null, accountId: null })).toBe(false);
    expect(hasNonTextCondition({ direction: "any", minAmountCents: 0, maxAmountCents: null, accountId: null })).toBe(true);
    expect(hasNonTextCondition({ direction: "any", minAmountCents: null, maxAmountCents: null, accountId: "acc" })).toBe(true);
  });
});
