import { addMonths, monthOf, monthsUntil, type ISODate, type ISOMonth } from "./dates";
import type { Cents } from "./money";

export type GoalHealth = "concluida" | "no-ritmo" | "atrasada" | "sem-prazo" | "sem-aportes";

export interface GoalProgressInput {
  targetCents: Cents;
  savedCents: Cents;
  targetDate: ISODate | null;
  today: ISODate;
  /** Contributions per month (any order); used to estimate the saving pace. */
  monthlyContributions: ReadonlyArray<{ month: ISOMonth; amountCents: Cents }>;
}

export interface GoalProgress {
  progressRatio: number;
  remainingCents: Cents;
  monthsLeft: number | null;
  /** Monthly contribution needed from now on to hit the target date. */
  requiredMonthlyCents: Cents | null;
  /** Average monthly contribution over the last 3 months. */
  averageMonthlyCents: Cents;
  /** Month in which the goal is reached at the current pace. */
  projectedMonth: ISOMonth | null;
  health: GoalHealth;
}

const PACE_WINDOW = 3;

export function computeGoalProgress(input: GoalProgressInput): GoalProgress {
  const remaining = Math.max(0, input.targetCents - input.savedCents);
  const progressRatio = input.targetCents > 0 ? Math.min(1, input.savedCents / input.targetCents) : 1;

  const current = monthOf(input.today);
  const windowStart = addMonths(current, -(PACE_WINDOW - 1));
  const recent = input.monthlyContributions.filter((c) => c.month >= windowStart && c.month <= current);
  const recentTotal = recent.reduce((s, c) => s + c.amountCents, 0);
  const averageMonthly = Math.max(0, Math.round(recentTotal / PACE_WINDOW));

  const monthsLeft = input.targetDate ? monthsUntil(input.today, input.targetDate) : null;
  const requiredMonthly =
    monthsLeft == null ? null : monthsLeft === 0 ? remaining : Math.ceil(remaining / monthsLeft);
  const projectedMonth =
    remaining === 0 ? current : averageMonthly > 0 ? addMonths(current, Math.ceil(remaining / averageMonthly)) : null;

  let health: GoalHealth;
  if (remaining === 0) health = "concluida";
  else if (input.targetDate == null) health = averageMonthly > 0 ? "sem-prazo" : "sem-aportes";
  else if (averageMonthly === 0) health = "sem-aportes";
  else if (requiredMonthly != null && averageMonthly >= requiredMonthly) health = "no-ritmo";
  else health = "atrasada";

  return {
    progressRatio,
    remainingCents: remaining,
    monthsLeft,
    requiredMonthlyCents: requiredMonthly,
    averageMonthlyCents: averageMonthly,
    projectedMonth,
    health,
  };
}

/** Months needed to reach `target` saving `monthly` with a monthly yield (e.g. 0.008 ≈ 100% CDI). */
export function monthsToTarget(params: { startCents: Cents; monthlyCents: Cents; targetCents: Cents; monthlyRate?: number }): number | null {
  const { startCents, monthlyCents, targetCents, monthlyRate = 0 } = params;
  if (startCents >= targetCents) return 0;
  if (monthlyCents <= 0 && monthlyRate <= 0) return null;
  let balance = startCents;
  for (let m = 1; m <= 1200; m++) {
    balance = balance * (1 + monthlyRate) + monthlyCents;
    if (balance >= targetCents) return m;
  }
  return null;
}
