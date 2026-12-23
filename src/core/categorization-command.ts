import type { CategoryGroup } from "@/db/schema";
import { formatBRL, toCents, type Cents } from "./money";
import { ruleMatches, type RuleSpec, type RuleTarget } from "./rules";

/**
 * Natural-language bulk recategorization ("todas as saídas de 2600 são financiamento").
 *
 * The LLM only turns the sentence into a `ModelCommand` (reais, flat, nullable fields —
 * friendly to structured outputs). Everything after that is deterministic and local:
 * validation, conversion to cents, matching, preview and the rule for future syncs.
 * The model never sees a transaction.
 */
export const MATCH_TYPES = ["contains", "equals", "starts_with"] as const;
export type CommandMatchType = (typeof MATCH_TYPES)[number];
export type Direction = "any" | "in" | "out";

/** Raw structured output from the model. Amounts in reais, as the user said them. */
export interface ModelCommand {
  understood: boolean;
  /** Why it could not be understood (pt-BR), when `understood` is false. */
  reason: string | null;
  /** One-line pt-BR description of what will happen. */
  summary: string;
  text: string | null;
  matchType: CommandMatchType;
  direction: Direction;
  minAmount: number | null;
  maxAmount: number | null;
  currentCategoryId: string | null;
  targetCategoryId: string | null;
  newCategoryName: string | null;
  newCategoryGroup: CategoryGroup | null;
  applyToFuture: boolean;
}

export interface CommandFilter {
  text: string | null;
  matchType: CommandMatchType;
  direction: Direction;
  minAmountCents: Cents | null;
  maxAmountCents: Cents | null;
  currentCategoryId: string | null;
}

export type CommandTarget = { categoryId: string } | { newCategory: { name: string; group: CategoryGroup } };

export interface CategorizationCommand {
  filter: CommandFilter;
  target: CommandTarget;
  applyToFuture: boolean;
  summary: string;
}

export type CommandResult = { ok: true; command: CategorizationCommand } | { ok: false; error: string };

const MAX_NAME = 60;

/** Validate and normalize the model's output against the real category catalog. */
export function commandFromModel(raw: ModelCommand, knownCategoryIds: ReadonlySet<string>): CommandResult {
  if (!raw.understood) return { ok: false, error: raw.reason?.trim() || "Não entendi o pedido. Tente algo como “todas as saídas de R$ 2.600 são financiamento”." };

  const text = raw.text?.trim() ? raw.text.trim() : null;
  let min = raw.minAmount != null && Number.isFinite(raw.minAmount) ? toCents(Math.abs(raw.minAmount)) : null;
  let max = raw.maxAmount != null && Number.isFinite(raw.maxAmount) ? toCents(Math.abs(raw.maxAmount)) : null;
  if (min != null && max != null && min > max) [min, max] = [max, min];
  const currentCategoryId = raw.currentCategoryId && knownCategoryIds.has(raw.currentCategoryId) ? raw.currentCategoryId : null;

  const filter: CommandFilter = { text, matchType: raw.matchType, direction: raw.direction, minAmountCents: min, maxAmountCents: max, currentCategoryId };
  if (!text && min == null && max == null && !currentCategoryId) {
    return { ok: false, error: "O pedido ficou amplo demais: diga um texto da descrição, um valor ou a categoria atual das transações." };
  }

  let target: CommandTarget;
  if (raw.targetCategoryId && knownCategoryIds.has(raw.targetCategoryId)) {
    target = { categoryId: raw.targetCategoryId };
  } else if (raw.newCategoryName?.trim()) {
    const group = raw.newCategoryGroup ?? (raw.direction === "in" ? "renda" : "estilo");
    target = { newCategory: { name: raw.newCategoryName.trim().slice(0, MAX_NAME), group } };
  } else {
    return { ok: false, error: "Não identifiquei a categoria de destino. Diga para qual categoria as transações devem ir." };
  }

  if ("categoryId" in target && target.categoryId === currentCategoryId) {
    return { ok: false, error: "As transações já estão nessa categoria." };
  }

  return {
    ok: true,
    command: { filter, target, applyToFuture: raw.applyToFuture && canBecomeRule(filter), summary: raw.summary.trim() || "Recategorizar transações" },
  };
}

const hasRuleCondition = (f: CommandFilter) => f.text != null || f.minAmountCents != null || f.maxAmountCents != null;

/**
 * A rule can express text, amount and direction, but not "currently in category X". Dropping that
 * condition would make the rule broader than the preview the user confirmed, so such a filter
 * applies to today's transactions only.
 */
export function canBecomeRule(filter: CommandFilter): boolean {
  return filter.currentCategoryId == null && hasRuleCondition(filter);
}

function asRuleSpec(filter: CommandFilter, setCategoryId: string | null): RuleSpec {
  return {
    id: "command",
    priority: 0,
    enabled: true,
    matchType: filter.matchType,
    pattern: filter.text ?? "",
    direction: filter.direction,
    minAmountCents: filter.minAmountCents,
    maxAmountCents: filter.maxAmountCents,
    accountId: null,
    setCategoryId,
    setDescription: null,
    setExcluded: null,
  };
}

export function commandMatches(filter: CommandFilter, tx: RuleTarget & { categoryId: string | null }): boolean {
  if (filter.currentCategoryId && tx.categoryId !== filter.currentCategoryId) return false;
  if (!hasRuleCondition(filter)) {
    // Only the current category narrows it: still honor direction.
    if (filter.direction === "in") return tx.amountCents > 0;
    if (filter.direction === "out") return tx.amountCents < 0;
    return true;
  }
  return ruleMatches(asRuleSpec(filter, null), tx);
}

/** Input for `createRule` so new transactions land in the right category after every sync. */
export function ruleFromCommand(filter: CommandFilter, categoryId: string, categoryName: string) {
  if (!canBecomeRule(filter)) return null;
  const parts: string[] = [];
  if (filter.text) parts.push(`“${filter.text}”`);
  if (filter.minAmountCents != null && filter.minAmountCents === filter.maxAmountCents) parts.push(formatBRL(filter.minAmountCents));
  else {
    if (filter.minAmountCents != null) parts.push(`≥ ${formatBRL(filter.minAmountCents)}`);
    if (filter.maxAmountCents != null) parts.push(`≤ ${formatBRL(filter.maxAmountCents)}`);
  }
  const spec = asRuleSpec(filter, categoryId);
  return {
    name: `Assistente: ${parts.join(" · ")} → ${categoryName}`.slice(0, 80),
    pattern: spec.pattern,
    matchType: spec.matchType,
    direction: spec.direction,
    minAmountCents: spec.minAmountCents,
    maxAmountCents: spec.maxAmountCents,
    setCategoryId: categoryId,
    // Explicit, recent intent beats older generic rules (default priority 100).
    priority: 50,
  };
}
