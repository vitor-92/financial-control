import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { hasNonTextCondition } from "@/core/rules";
import { RULE_MATCH_TYPES, rules, categories } from "@/db/schema";
import type { DB } from "@/db/client";
import { reapplyRules } from "./categorize";
import { newId, nowIso } from "./ids";

export const ruleInputSchema = z
  .object({
    name: z.string().min(1).max(80),
    pattern: z.string().trim().max(200),
    matchType: z.enum(RULE_MATCH_TYPES).default("contains"),
    direction: z.enum(["any", "in", "out"]).default("any"),
    minAmountCents: z.number().int().min(0).nullable().default(null),
    maxAmountCents: z.number().int().min(0).nullable().default(null),
    accountId: z.string().nullable().default(null),
    setCategoryId: z.string().nullable().default(null),
    setDescription: z.string().max(200).nullable().default(null),
    setExcluded: z.boolean().nullable().default(null),
    priority: z.number().int().default(100),
  })
  .refine((r) => r.setCategoryId || r.setDescription || r.setExcluded != null, "A regra precisa ter ao menos uma ação.")
  .refine((r) => r.pattern !== "" || hasNonTextCondition(r), "Informe um texto ou uma faixa de valor para a regra.")
  .refine((r) => r.matchType !== "regex" || isValidRegex(r.pattern), "Expressão regular inválida.");

function isValidRegex(p: string) {
  try {
    new RegExp(p);
    return true;
  } catch {
    return false;
  }
}

export function listRules(db: DB) {
  return db
    .select({ rule: rules, categoryName: categories.name, categoryColor: categories.color })
    .from(rules)
    .leftJoin(categories, eq(categories.id, rules.setCategoryId))
    .orderBy(asc(rules.priority), asc(rules.createdAt))
    .all();
}

/** Creates the rule and (optionally) applies it retroactively. Returns rows changed. */
export function createRule(db: DB, input: z.input<typeof ruleInputSchema>, opts: { applyToExisting?: boolean } = {}) {
  const v = ruleInputSchema.parse(input);
  const id = newId();
  db.insert(rules).values({ id, ...v }).run();
  const changed = opts.applyToExisting === false ? 0 : reapplyRules(db, { ruleId: id });
  return { id, changed };
}

export function setRuleEnabled(db: DB, id: string, enabled: boolean) {
  return db.update(rules).set({ enabled, updatedAt: nowIso() }).where(eq(rules.id, id)).run().changes;
}

export function deleteRule(db: DB, id: string) {
  return db.delete(rules).where(eq(rules.id, id)).run().changes;
}
