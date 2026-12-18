import { and, asc, count, eq } from "drizzle-orm";
import { z } from "zod";
import { kindForGroup, uniqueCategoryId } from "@/core/categories";
import type { DB } from "@/db/client";
import { CATEGORY_GROUPS, categories, transactions } from "@/db/schema";
import { nowIso } from "./ids";

const HEX = /^#[0-9a-f]{6}$/i;
const PALETTE = ["#0ea5e9", "#f97316", "#a855f7", "#10b981", "#ec4899", "#f59e0b", "#6366f1", "#14b8a6"];

export const categoryInputSchema = z.object({
  name: z.string().trim().min(1, "Dê um nome à categoria.").max(60),
  group: z.enum(CATEGORY_GROUPS),
  color: z.string().regex(HEX).optional(),
  icon: z.string().min(1).max(40).optional(),
});

/** Every category with how many transactions use it — for the management screen. */
export function listCategoriesWithUsage(db: DB) {
  const usage = new Map(
    db.select({ id: transactions.categoryId, n: count() }).from(transactions).groupBy(transactions.categoryId).all().map((r) => [r.id, r.n]),
  );
  return db
    .select()
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.name))
    .all()
    .map((c) => ({ ...c, transactionCount: usage.get(c.id) ?? 0 }));
}

/** Creates a user category; kind follows the group (renda → receita, transferência → fora dos relatórios). */
export function createCategory(db: DB, input: z.input<typeof categoryInputSchema>) {
  const v = categoryInputSchema.parse(input);
  const all = db.select({ id: categories.id, name: categories.name, sortOrder: categories.sortOrder }).from(categories).all();
  const clash = all.find((c) => c.name.localeCompare(v.name, "pt-BR", { sensitivity: "base" }) === 0);
  if (clash) return { id: clash.id, created: false };
  const id = uniqueCategoryId(v.name, new Set(all.map((c) => c.id)));
  db.insert(categories)
    .values({
      id,
      name: v.name,
      kind: kindForGroup(v.group),
      group: v.group,
      icon: v.icon ?? "tag",
      color: v.color ?? PALETTE[all.length % PALETTE.length],
      sortOrder: Math.max(0, ...all.map((c) => c.sortOrder)) + 1,
      isSystem: false,
    })
    .run();
  return { id, created: true };
}

export const categoryPatchSchema = categoryInputSchema.partial();

/**
 * Rename / recolor / regroup. A system category may move between groups of the same
 * kind (e.g. Pix a terceiros: estilo → essencial) but never change kind, because the
 * cash-flow math (receita × despesa × transferência) depends on it.
 */
export function updateCategory(db: DB, id: string, patch: z.input<typeof categoryPatchSchema>) {
  const v = categoryPatchSchema.parse(patch);
  const current = db.select().from(categories).where(eq(categories.id, id)).get();
  if (!current) throw new Error("Categoria não encontrada.");
  const set: Partial<typeof categories.$inferInsert> = {};
  if (v.name) set.name = v.name;
  if (v.color) set.color = v.color;
  if (v.icon) set.icon = v.icon;
  if (v.group && v.group !== current.group) {
    const kind = kindForGroup(v.group);
    if (current.isSystem && kind !== current.kind) {
      throw new Error("Categorias padrão só mudam de grupo dentro do mesmo tipo (despesa, receita ou transferência).");
    }
    set.group = v.group;
    set.kind = kind;
  }
  if (Object.keys(set).length === 0) return 0;
  return db.update(categories).set(set).where(eq(categories.id, id)).run().changes;
}

/**
 * Deletes a user category. Its transactions fall back to "Outros"/"Outras receitas"
 * and go to the review inbox; rules and budgets pointing to it are removed (FK cascade).
 */
export function deleteCategory(db: DB, id: string) {
  const current = db.select().from(categories).where(eq(categories.id, id)).get();
  if (!current) return 0;
  if (current.isSystem) throw new Error("Categorias padrão não podem ser excluídas — renomeie ou mude o grupo.");
  db.transaction((t) => {
    const fallback = current.kind === "income" ? "outras-receitas" : current.kind === "transfer" ? "transferencias" : "outros";
    t.update(transactions)
      .set({ categoryId: fallback, categorySource: "default", needsReview: true, updatedAt: nowIso() })
      .where(eq(transactions.categoryId, id))
      .run();
    t.delete(categories).where(and(eq(categories.id, id), eq(categories.isSystem, false))).run();
  });
  return 1;
}
