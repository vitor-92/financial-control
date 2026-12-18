import { daysInMonth, monthOf, parts, type ISODate, type ISOMonth } from "./dates";
import type { Cents } from "./money";

export type BudgetHealth = "ok" | "atencao" | "estourado";

export interface BudgetStatusInput {
  month: ISOMonth;
  today: ISODate;
  limitCents: Cents;
  /** Net spending in the month as a positive number (refunds already subtracted). */
  spentCents: Cents;
  /** Unspent (positive) or overspent (negative) amount carried from previous months. */
  carryoverCents?: Cents;
}

export interface BudgetStatus {
  availableCents: Cents;
  remainingCents: Cents;
  usedRatio: number;
  /** How much of the month has elapsed, 0..1. */
  elapsedRatio: number;
  /** What "on pace" spending would be by today. */
  expectedByTodayCents: Cents;
  /** Straight-line projection of end-of-month spending. */
  projectedCents: Cents;
  /** Daily amount that can still be spent to finish within budget. */
  dailyAllowanceCents: Cents;
  health: BudgetHealth;
}

export function monthElapsedRatio(month: ISOMonth, today: ISODate): number {
  const current = monthOf(today);
  if (month < current) return 1;
  if (month > current) return 0;
  return parts(today).d / daysInMonth(month);
}

export function computeBudgetStatus(input: BudgetStatusInput): BudgetStatus {
  const available = input.limitCents + (input.carryoverCents ?? 0);
  const spent = Math.max(0, input.spentCents);
  const remaining = available - spent;
  const elapsed = monthElapsedRatio(input.month, input.today);
  const usedRatio = available > 0 ? spent / available : spent > 0 ? Infinity : 0;
  const expected = Math.round(available * elapsed);
  const projected = elapsed > 0 ? Math.round(spent / elapsed) : spent;
  const currentMonth = monthOf(input.today);
  const daysLeft =
    input.month < currentMonth
      ? 0
      : input.month > currentMonth
        ? daysInMonth(input.month)
        : daysInMonth(input.month) - parts(input.today).d + 1; // today still counts
  const dailyAllowance = daysLeft > 0 ? Math.max(0, Math.floor(remaining / daysLeft)) : 0;

  let health: BudgetHealth = "ok";
  if (spent > available) health = "estourado";
  else if (usedRatio >= 0.9 || (elapsed >= 0.25 && elapsed < 1 && projected > available * 1.05)) health = "atencao";

  return {
    availableCents: available,
    remainingCents: remaining,
    usedRatio,
    elapsedRatio: elapsed,
    expectedByTodayCents: expected,
    projectedCents: projected,
    dailyAllowanceCents: dailyAllowance,
    health,
  };
}

/**
 * YNAB-style rollover: every closed month adds (limit − spent) to the carry,
 * so savings accumulate and overspending is paid back by future months.
 * `history` must be ordered oldest → newest and contain only closed months.
 */
export function computeCarryover(history: ReadonlyArray<{ limitCents: Cents; spentCents: Cents }>): Cents {
  return history.reduce((carry, m) => carry + m.limitCents - Math.max(0, m.spentCents), 0);
}

/** Suggest a monthly limit from recent history: median of the last months, rounded up to R$10. */
export function suggestBudget(monthlySpentCents: readonly Cents[]): Cents {
  const values = monthlySpentCents.filter((v) => v > 0).sort((a, b) => a - b);
  if (values.length === 0) return 0;
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 ? values[mid]! : Math.round((values[mid - 1]! + values[mid]!) / 2);
  return Math.ceil(median / 1000) * 1000;
}
