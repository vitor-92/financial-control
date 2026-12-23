import { and, eq, ne, sql } from "drizzle-orm";
import { CARD_BILL_CATEGORY, isCardBillPayment, mapPluggyCategory } from "@/core/categories";
import { applyRules, type RuleSpec } from "@/core/rules";
import type { DB } from "@/db/client";
import { rules, transactions, type Transaction } from "@/db/schema";

export function loadRuleSpecs(db: DB): RuleSpec[] {
  return db.select().from(rules).where(eq(rules.enabled, true)).all();
}

export interface Categorization {
  categoryId: string;
  categorySource: "pluggy" | "rule" | "default";
  description?: string;
  isExcluded?: boolean;
  needsReview: boolean;
  ruleId?: string;
}

/**
 * Categorization pipeline for a NEW transaction (precedence high → low):
 *   1. user rules (explicit intent)
 *   2. card bill payments (never spending: the purchases are on the card)
 *   3. Pluggy's ML category mapped to our taxonomy
 *   4. direction-based default
 * Anything not confidently categorized lands in the review inbox.
 */
export function categorize(
  tx: Pick<Transaction, "description" | "descriptionRaw" | "merchantName" | "amountCents" | "accountId" | "pluggyCategoryId">,
  ruleSpecs: readonly RuleSpec[],
): Categorization {
  const effect = applyRules(tx, ruleSpecs);
  const mapped = isCardBillPayment(tx.description, tx.amountCents)
    ? { categoryId: CARD_BILL_CATEGORY, confident: true }
    : mapPluggyCategory(tx.pluggyCategoryId, tx.amountCents);
  if (effect?.categoryId) {
    return { categoryId: effect.categoryId, categorySource: "rule", description: effect.description, isExcluded: effect.isExcluded, needsReview: false, ruleId: effect.ruleId };
  }
  return {
    categoryId: mapped.categoryId,
    categorySource: tx.pluggyCategoryId ? "pluggy" : "default",
    description: effect?.description,
    isExcluded: effect?.isExcluded,
    needsReview: !mapped.confident,
    ruleId: effect?.ruleId,
  };
}

/**
 * Re-run rules over existing transactions, never overriding a category the
 * user picked by hand. Returns how many rows changed.
 */
export function reapplyRules(db: DB, opts: { ruleId?: string } = {}): number {
  const specs = loadRuleSpecs(db).filter((r) => !opts.ruleId || r.id === opts.ruleId);
  if (specs.length === 0) return 0;
  const candidates = db.select().from(transactions).where(ne(transactions.categorySource, "user")).all();
  let changed = 0;
  const hits = new Map<string, number>();
  db.transaction((t) => {
    for (const tx of candidates) {
      const effect = applyRules(tx, specs);
      if (!effect) continue;
      const patch: Partial<Transaction> = {};
      if (effect.categoryId && effect.categoryId !== tx.categoryId) {
        patch.categoryId = effect.categoryId;
        patch.categorySource = "rule";
        patch.needsReview = false;
      }
      if (effect.description && effect.description !== tx.description) patch.description = effect.description;
      if (effect.isExcluded != null && effect.isExcluded !== tx.isExcluded) patch.isExcluded = effect.isExcluded;
      if (Object.keys(patch).length === 0) continue;
      t.update(transactions).set({ ...patch, updatedAt: new Date().toISOString() }).where(eq(transactions.id, tx.id)).run();
      hits.set(effect.ruleId, (hits.get(effect.ruleId) ?? 0) + 1);
      changed++;
    }
    for (const [ruleId, count] of hits) {
      t.update(rules).set({ timesApplied: sql`${rules.timesApplied} + ${count}` }).where(and(eq(rules.id, ruleId))).run();
    }
  });
  return changed;
}
