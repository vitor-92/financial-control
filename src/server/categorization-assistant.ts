import { asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  commandFromModel, commandMatches, MATCH_TYPES, ruleFromCommand, type CategorizationCommand,
} from "@/core/categorization-command";
import type { DB } from "@/db/client";
import { CATEGORY_GROUPS, categories, transactions } from "@/db/schema";
import type { CatalogEntry, CommandInterpreter } from "@/integrations/anthropic/categorization-interpreter";
import { createCategory } from "./categories";
import { nowIso } from "./ids";
import { createRule } from "./rules";

/**
 * "Diga em português o que recategorizar": interpret → preview → confirm → apply.
 * The interpreter (LLM) only sees the sentence and the category catalog; matching,
 * preview and writes are local and deterministic.
 */

export function categoryCatalog(db: DB): CatalogEntry[] {
  return db
    .select({ id: categories.id, name: categories.name, group: categories.group, kind: categories.kind })
    .from(categories)
    .orderBy(asc(categories.sortOrder))
    .all();
}

export interface CommandPreview {
  total: number;
  /** Sum of |amount| of the matches. */
  volumeCents: number;
  /** Matches the user had categorized by hand — they will change too (the new instruction is more recent). */
  manuallyCategorized: number;
  sample: { id: string; date: string; description: string; amountCents: number; categoryName: string | null }[];
  targetName: string;
  targetIsNew: boolean;
}

export type CategorizationPlan = { command: CategorizationCommand; preview: CommandPreview };

function matchingTransactions(db: DB, command: CategorizationCommand) {
  return db
    .select({
      id: transactions.id,
      date: transactions.date,
      description: transactions.description,
      descriptionRaw: transactions.descriptionRaw,
      merchantName: transactions.merchantName,
      amountCents: transactions.amountCents,
      accountId: transactions.accountId,
      categoryId: transactions.categoryId,
      categorySource: transactions.categorySource,
      categoryName: categories.name,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .orderBy(desc(transactions.date))
    .all()
    .filter((tx) => commandMatches(command.filter, tx));
}

export function previewCommand(db: DB, command: CategorizationCommand, sampleSize = 8): CommandPreview {
  const targetId = "categoryId" in command.target ? command.target.categoryId : null;
  const matches = matchingTransactions(db, command).filter((tx) => tx.categoryId !== targetId);
  const target = targetId ? db.select({ name: categories.name }).from(categories).where(eq(categories.id, targetId)).get() : null;
  return {
    total: matches.length,
    volumeCents: matches.reduce((s, tx) => s + Math.abs(tx.amountCents), 0),
    manuallyCategorized: matches.filter((tx) => tx.categorySource === "user").length,
    sample: matches.slice(0, sampleSize).map(({ id, date, description, amountCents, categoryName }) => ({ id, date, description, amountCents, categoryName })),
    targetName: "newCategory" in command.target ? command.target.newCategory.name : (target?.name ?? command.target.categoryId),
    targetIsNew: "newCategory" in command.target,
  };
}

export async function interpretCategorization(db: DB, instruction: string, interpreter: CommandInterpreter): Promise<{ ok: true; plan: CategorizationPlan } | { ok: false; error: string }> {
  const text = instruction.trim();
  if (text.length < 5) return { ok: false, error: "Escreva o que quer recategorizar, ex.: “todas as saídas de R$ 2.600 são financiamento”." };
  if (text.length > 400) return { ok: false, error: "Instrução longa demais — divida em pedidos menores." };
  const catalog = categoryCatalog(db);
  const raw = await interpreter.interpret(text, catalog);
  const result = commandFromModel(raw, new Set(catalog.map((c) => c.id)));
  if (!result.ok) return result;
  return { ok: true, plan: { command: result.command, preview: previewCommand(db, result.command) } };
}

/** The command round-trips through the browser between preview and confirm, so it is re-validated here. */
export const commandSchema: z.ZodType<CategorizationCommand> = z.object({
  filter: z.object({
    text: z.string().max(200).nullable(),
    matchType: z.enum(MATCH_TYPES),
    direction: z.enum(["any", "in", "out"]),
    minAmountCents: z.number().int().min(0).nullable(),
    maxAmountCents: z.number().int().min(0).nullable(),
    currentCategoryId: z.string().nullable(),
  }),
  target: z.union([
    z.object({ categoryId: z.string().min(1) }),
    z.object({ newCategory: z.object({ name: z.string().trim().min(1).max(60), group: z.enum(CATEGORY_GROUPS) }) }),
  ]),
  applyToFuture: z.boolean(),
  summary: z.string().max(300),
});

/**
 * Applies a confirmed command: creates the category if needed, moves every match
 * (marked as the user's choice, so sync never overrides it) and, when asked, saves a
 * rule so future synced transactions land in the same category.
 */
export function applyCommand(db: DB, input: unknown): { changed: number; categoryName: string; ruleCreated: boolean } {
  const command = commandSchema.parse(input);
  if (!command.filter.text && command.filter.minAmountCents == null && command.filter.maxAmountCents == null && !command.filter.currentCategoryId) {
    throw new Error("Filtro vazio: nada foi alterado.");
  }
  return db.transaction(() => {
    let categoryId: string;
    if ("newCategory" in command.target) {
      categoryId = createCategory(db, command.target.newCategory).id;
    } else {
      categoryId = command.target.categoryId;
    }
    const category = db.select().from(categories).where(eq(categories.id, categoryId)).get();
    if (!category) throw new Error("Categoria de destino não existe mais.");

    const ids = matchingTransactions(db, command).filter((tx) => tx.categoryId !== categoryId).map((tx) => tx.id);
    for (let i = 0; i < ids.length; i += 500) {
      db.update(transactions)
        .set({ categoryId, categorySource: "user", needsReview: false, updatedAt: nowIso() })
        .where(inArray(transactions.id, ids.slice(i, i + 500)))
        .run();
    }

    const rule = command.applyToFuture ? ruleFromCommand(command.filter, categoryId, category.name) : null;
    if (rule) createRule(db, rule, { applyToExisting: false });
    return { changed: ids.length, categoryName: category.name, ruleCreated: rule != null };
  });
}
