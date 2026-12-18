import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { computeBudgetStatus, computeCarryover, suggestBudget, type BudgetStatus } from "@/core/budgets";
import { spendingByCategory } from "@/core/cashflow";
import { addMonths, monthOf, monthRange, monthsBetween, today as todayFn, type ISOMonth } from "@/core/dates";
import type { DB } from "@/db/client";
import { budgets, categories, type Budget, type Category } from "@/db/schema";
import { newId, nowIso } from "./ids";
import { reportTransactions } from "./transactions";

export interface BudgetView {
  budget: Budget;
  category: Category;
  spentCents: number;
  carryoverCents: number;
  status: BudgetStatus;
}

/** Spending per category for each month in [from, to] — one query, bucketed in memory. */
function spendingMatrix(db: DB, from: ISOMonth, to: ISOMonth): Map<ISOMonth, Map<string, number>> {
  const txs = reportTransactions(db, monthRange(from).start, monthRange(to).end);
  const out = new Map<ISOMonth, Map<string, number>>();
  for (const m of monthsBetween(from, to)) out.set(m, spendingByCategory(txs.filter((t) => monthOf(t.date) === m)));
  return out;
}

export function listBudgets(db: DB, month: ISOMonth, today = todayFn()): BudgetView[] {
  const rows = db
    .select({ budget: budgets, category: categories })
    .from(budgets)
    .innerJoin(categories, eq(categories.id, budgets.categoryId))
    .orderBy(asc(categories.sortOrder))
    .all();
  if (rows.length === 0) return [];

  // Rollover looks back at most 12 closed months, starting when the budget was created.
  const lookback = addMonths(month, -12);
  const matrix = spendingMatrix(db, lookback, month);

  return rows.map(({ budget, category }) => {
    const spent = matrix.get(month)?.get(category.id) ?? 0;
    let carryover = 0;
    if (budget.rollover) {
      const createdMonth = monthOf(budget.createdAt.slice(0, 10));
      const start = createdMonth > lookback ? createdMonth : lookback;
      const closed = start < month ? monthsBetween(start, addMonths(month, -1)) : [];
      carryover = computeCarryover(closed.map((m) => ({ limitCents: budget.amountCents, spentCents: matrix.get(m)?.get(category.id) ?? 0 })));
    }
    return {
      budget,
      category,
      spentCents: spent,
      carryoverCents: carryover,
      status: computeBudgetStatus({ month, today, limitCents: budget.amountCents, spentCents: spent, carryoverCents: carryover }),
    };
  });
}

export const budgetInputSchema = z.object({
  categoryId: z.string().min(1),
  amountCents: z.number().int().positive(),
  rollover: z.boolean().default(false),
});

export function upsertBudget(db: DB, input: z.input<typeof budgetInputSchema>) {
  const v = budgetInputSchema.parse(input);
  const category = db.select().from(categories).where(eq(categories.id, v.categoryId)).get();
  if (!category) throw new Error(`Categoria inexistente: ${v.categoryId}`);
  if (category.kind !== "expense") throw new Error("Orçamentos só se aplicam a categorias de despesa.");
  db.insert(budgets)
    .values({ id: newId(), ...v })
    .onConflictDoUpdate({ target: budgets.categoryId, set: { amountCents: v.amountCents, rollover: v.rollover, updatedAt: nowIso() } })
    .run();
}

export function deleteBudget(db: DB, categoryId: string) {
  return db.delete(budgets).where(eq(budgets.categoryId, categoryId)).run().changes;
}

/** Suggested limits for every expense category with history but no budget yet. */
export function budgetSuggestions(db: DB, month: ISOMonth, months = 3) {
  const from = addMonths(month, -months);
  const to = addMonths(month, -1);
  const matrix = spendingMatrix(db, from, to);
  const existing = new Set(db.select({ id: budgets.categoryId }).from(budgets).all().map((r) => r.id));
  const cats = db.select().from(categories).where(eq(categories.kind, "expense")).orderBy(asc(categories.sortOrder)).all();
  return cats
    .filter((c) => !existing.has(c.id))
    .map((c) => ({
      category: c,
      history: monthsBetween(from, to).map((m) => matrix.get(m)?.get(c.id) ?? 0),
    }))
    .map((s) => ({ ...s, suggestedCents: suggestBudget(s.history) }))
    .filter((s) => s.suggestedCents > 0);
}
