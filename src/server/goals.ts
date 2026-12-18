import { asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { today as todayFn } from "@/core/dates";
import { computeGoalProgress, type GoalProgress } from "@/core/goals";
import type { DB } from "@/db/client";
import { accounts, goalContributions, goals, type Goal } from "@/db/schema";
import { newId, nowIso } from "./ids";

export interface GoalView {
  goal: Goal;
  savedCents: number;
  linkedAccountName: string | null;
  progress: GoalProgress;
}

export function listGoals(db: DB, opts: { includeArchived?: boolean; today?: string } = {}): GoalView[] {
  const today = opts.today ?? todayFn();
  const rows = db
    .select({ goal: goals, account: { name: accounts.name, displayName: accounts.displayName, balanceCents: accounts.balanceCents } })
    .from(goals)
    .leftJoin(accounts, eq(accounts.id, goals.linkedAccountId))
    .where(opts.includeArchived ? undefined : sql`${goals.status} != 'archived'`)
    .orderBy(asc(goals.priority), asc(goals.createdAt))
    .all();
  if (rows.length === 0) return [];

  const contribs = db
    .select({ goalId: goalContributions.goalId, month: sql<string>`substr(${goalContributions.date}, 1, 7)`, amountCents: sql<number>`sum(${goalContributions.amountCents})` })
    .from(goalContributions)
    .where(inArray(goalContributions.goalId, rows.map((r) => r.goal.id)))
    .groupBy(goalContributions.goalId, sql`substr(${goalContributions.date}, 1, 7)`)
    .all();

  return rows.map(({ goal, account }) => {
    const mine = contribs.filter((c) => c.goalId === goal.id);
    const manualSaved = mine.reduce((s, c) => s + c.amountCents, 0);
    const savedCents = goal.linkedAccountId && account?.balanceCents != null ? account.balanceCents : manualSaved;
    return {
      goal,
      savedCents,
      linkedAccountName: account ? (account.displayName ?? account.name) : null,
      progress: computeGoalProgress({
        targetCents: goal.targetCents,
        savedCents,
        targetDate: goal.targetDate,
        today,
        monthlyContributions: mine.map((c) => ({ month: c.month, amountCents: c.amountCents })),
      }),
    };
  });
}

export const goalInputSchema = z.object({
  name: z.string().min(1).max(80),
  icon: z.string().default("target"),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#10b981"),
  targetCents: z.number().int().positive(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  linkedAccountId: z.string().nullable().default(null),
  initialCents: z.number().int().min(0).default(0),
});

export function createGoal(db: DB, input: z.input<typeof goalInputSchema>) {
  const { initialCents, ...v } = goalInputSchema.parse(input);
  const id = newId();
  db.transaction((t) => {
    t.insert(goals).values({ id, ...v }).run();
    if (initialCents > 0) {
      t.insert(goalContributions).values({ id: newId(), goalId: id, date: todayFn(), amountCents: initialCents, note: "Saldo inicial" }).run();
    }
  });
  return id;
}

export function updateGoal(db: DB, id: string, patch: Partial<Pick<Goal, "name" | "targetCents" | "targetDate" | "status" | "color" | "icon" | "linkedAccountId">>) {
  return db.update(goals).set({ ...patch, updatedAt: nowIso() }).where(eq(goals.id, id)).run().changes;
}

export function deleteGoal(db: DB, id: string) {
  return db.delete(goals).where(eq(goals.id, id)).run().changes;
}

export const contributionSchema = z.object({
  goalId: z.string(),
  amountCents: z.number().int().refine((v) => v !== 0),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  note: z.string().max(200).nullable().optional(),
});

export function addContribution(db: DB, input: z.input<typeof contributionSchema>) {
  const v = contributionSchema.parse(input);
  db.insert(goalContributions).values({ id: newId(), goalId: v.goalId, amountCents: v.amountCents, date: v.date ?? todayFn(), note: v.note ?? null }).run();
  // Auto-complete
  const [view] = listGoals(db).filter((g) => g.goal.id === v.goalId);
  if (view && view.progress.health === "concluida" && view.goal.status === "active") updateGoal(db, v.goalId, { status: "achieved" });
}

/** Sum of the monthly contributions every active dated goal needs — used by "seguro para gastar". */
export function plannedMonthlySavings(views: readonly GoalView[]): number {
  return views
    .filter((v) => v.goal.status === "active")
    .reduce((s, v) => s + (v.progress.requiredMonthlyCents ?? 0), 0);
}

