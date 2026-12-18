import { merchantKey, normalizeText } from "./text";

/** Structural subset of the `rules` row so the engine stays IO-free. */
export interface RuleSpec {
  id: string;
  priority: number;
  enabled: boolean;
  matchType: "contains" | "equals" | "starts_with" | "regex";
  pattern: string;
  direction: "any" | "in" | "out";
  minAmountCents: number | null;
  maxAmountCents: number | null;
  accountId: string | null;
  setCategoryId: string | null;
  setDescription: string | null;
  setExcluded: boolean | null;
}

export interface RuleTarget {
  description: string;
  descriptionRaw?: string | null;
  merchantName?: string | null;
  amountCents: number;
  accountId: string;
}

export interface RuleEffect {
  ruleId: string;
  categoryId?: string;
  description?: string;
  isExcluded?: boolean;
}

const regexCache = new Map<string, RegExp | null>();

function compile(pattern: string): RegExp | null {
  if (!regexCache.has(pattern)) {
    try {
      regexCache.set(pattern, new RegExp(pattern, "i"));
    } catch {
      regexCache.set(pattern, null); // invalid user regex never matches, never throws
    }
  }
  return regexCache.get(pattern) ?? null;
}

function haystacks(tx: RuleTarget): string[] {
  return [tx.description, tx.descriptionRaw, tx.merchantName].filter((s): s is string => Boolean(s));
}

/**
 * A rule with no text pattern is allowed only when something else narrows it
 * (direction, amount or account) — "todas as saídas de R$ 2.600" — so an empty
 * rule can never swallow every transaction.
 */
export function hasNonTextCondition(rule: Pick<RuleSpec, "direction" | "minAmountCents" | "maxAmountCents" | "accountId">): boolean {
  return rule.minAmountCents != null || rule.maxAmountCents != null || rule.accountId != null;
}

export function ruleMatches(rule: RuleSpec, tx: RuleTarget): boolean {
  if (!rule.enabled) return false;
  if (rule.accountId && rule.accountId !== tx.accountId) return false;
  if (rule.direction === "in" && tx.amountCents <= 0) return false;
  if (rule.direction === "out" && tx.amountCents >= 0) return false;
  const abs = Math.abs(tx.amountCents);
  if (rule.minAmountCents != null && abs < rule.minAmountCents) return false;
  if (rule.maxAmountCents != null && abs > rule.maxAmountCents) return false;

  if (rule.pattern.trim() === "") return hasNonTextCondition(rule);

  const texts = haystacks(tx);
  if (rule.matchType === "regex") {
    const re = compile(rule.pattern);
    return re != null && texts.some((t) => re.test(t));
  }
  const needle = normalizeText(rule.pattern);
  if (!needle) return false;
  return texts.map(normalizeText).some((t) => {
    switch (rule.matchType) {
      case "equals":
        return t === needle;
      case "starts_with":
        return t.startsWith(needle);
      default:
        return t.includes(needle);
    }
  });
}

/** First matching rule by (priority asc, id asc) wins — deterministic and explainable. */
export function applyRules(tx: RuleTarget, rules: readonly RuleSpec[]): RuleEffect | null {
  const ordered = [...rules].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  for (const rule of ordered) {
    if (!ruleMatches(rule, tx)) continue;
    const effect: RuleEffect = { ruleId: rule.id };
    if (rule.setCategoryId) effect.categoryId = rule.setCategoryId;
    if (rule.setDescription) effect.description = rule.setDescription;
    if (rule.setExcluded != null) effect.isExcluded = rule.setExcluded;
    return effect;
  }
  return null;
}

/** Suggest a "contains" pattern from a transaction, used by "criar regra a partir desta transação". */
export function suggestPattern(tx: Pick<RuleTarget, "description" | "merchantName">): string {
  return merchantKey(tx.merchantName || tx.description) || normalizeText(tx.description);
}
