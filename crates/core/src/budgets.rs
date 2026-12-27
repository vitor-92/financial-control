//! Monthly limits per category: pace, projection and rollover.

use crate::dates::{day_of, days_in_month, month_of};
use crate::money::{Cents, round_half_up};
use crate::text_enum;
use serde::Serialize;

text_enum!(BudgetHealth { Ok = "ok", Attention = "atencao", Over = "estourado" });

pub struct BudgetInput<'a> {
    pub month: &'a str,
    pub today: &'a str,
    pub limit_cents: Cents,
    /// Net spending as a positive number (refunds already subtracted).
    pub spent_cents: Cents,
    /// Carried from previous months: positive = unspent, negative = overspent.
    pub carryover_cents: Cents,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetStatus {
    pub available_cents: Cents,
    pub remaining_cents: Cents,
    /// `None` when there is spending but nothing available (no meaningful percentage).
    pub used_ratio: Option<f64>,
    /// How much of the month has elapsed, 0..1.
    pub elapsed_ratio: f64,
    pub expected_by_today_cents: Cents,
    /// Straight-line projection of the month's spending.
    pub projected_cents: Cents,
    /// What can still be spent per day to finish within the budget.
    pub daily_allowance_cents: Cents,
    pub health: BudgetHealth,
}

pub fn month_elapsed_ratio(month: &str, today: &str) -> f64 {
    match month.cmp(month_of(today)) {
        std::cmp::Ordering::Less => 1.0,
        std::cmp::Ordering::Greater => 0.0,
        std::cmp::Ordering::Equal => day_of(today) as f64 / days_in_month(month) as f64,
    }
}

pub fn budget_status(input: &BudgetInput<'_>) -> BudgetStatus {
    let available = input.limit_cents + input.carryover_cents;
    let spent = input.spent_cents.max(0);
    let remaining = available - spent;
    let elapsed = month_elapsed_ratio(input.month, input.today);
    let used_ratio = match (available > 0, spent > 0) {
        (true, _) => Some(spent as f64 / available as f64),
        (false, true) => None,
        (false, false) => Some(0.0),
    };
    let projected = if elapsed > 0.0 { round_half_up(spent as f64 / elapsed) } else { spent };
    let days_left = match input.month.cmp(month_of(input.today)) {
        std::cmp::Ordering::Less => 0,
        std::cmp::Ordering::Greater => days_in_month(input.month),
        std::cmp::Ordering::Equal => days_in_month(input.month) - day_of(input.today) + 1, // today still counts
    };

    let nearly_used = used_ratio.is_none_or(|r| r >= 0.9);
    let off_pace = (0.25..1.0).contains(&elapsed) && projected as f64 > available as f64 * 1.05;
    let health = if spent > available {
        BudgetHealth::Over
    } else if nearly_used || off_pace {
        BudgetHealth::Attention
    } else {
        BudgetHealth::Ok
    };

    BudgetStatus {
        available_cents: available,
        remaining_cents: remaining,
        used_ratio,
        elapsed_ratio: elapsed,
        expected_by_today_cents: round_half_up(available as f64 * elapsed),
        projected_cents: projected,
        daily_allowance_cents: if days_left > 0 { remaining.max(0) / days_left } else { 0 },
        health,
    }
}

/// Every closed month adds (limit - spent), so savings accumulate and overspending is paid back.
pub fn carryover(limit_cents: Cents, closed_months_spent: &[Cents]) -> Cents {
    closed_months_spent.iter().map(|spent| limit_cents - spent.max(&0)).sum()
}

/// Suggested limit: median of the months with spending, rounded up to R$ 10.
pub fn suggest_budget(monthly_spent: &[Cents]) -> Cents {
    let mut values: Vec<Cents> = monthly_spent.iter().copied().filter(|v| *v > 0).collect();
    values.sort_unstable();
    let Some(&upper) = values.get(values.len() / 2) else { return 0 };
    let median = if values.len() % 2 == 1 { upper } else { (values[values.len() / 2 - 1] + upper + 1) / 2 };
    (median + 999) / 1000 * 1000
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(month: &str, today: &str, limit: Cents, spent: Cents, carry: Cents) -> BudgetStatus {
        budget_status(&BudgetInput { month, today, limit_cents: limit, spent_cents: spent, carryover_cents: carry })
    }

    #[test]
    fn flags_overspending() {
        let s = status("2026-05", "2026-05-31", 100_00, 120_00, 0);
        assert_eq!((s.health, s.remaining_cents), (BudgetHealth::Over, -20_00));
    }

    #[test]
    fn warns_when_the_pace_projects_an_overrun() {
        let s = status("2026-05", "2026-05-10", 1000_00, 600_00, 0);
        assert_eq!(s.health, BudgetHealth::Attention);
        assert_eq!(s.projected_cents, 1860_00);
    }

    #[test]
    fn is_ok_on_pace() {
        let s = status("2026-05", "2026-05-15", 1000_00, 400_00, 0);
        assert_eq!((s.health, s.daily_allowance_cents), (BudgetHealth::Ok, 600_00 / 17));
    }

    #[test]
    fn carryover_changes_what_is_available() {
        assert_eq!(status("2026-05", "2026-05-15", 500_00, 0, 200_00).available_cents, 700_00);
        let drained = status("2026-05", "2026-05-15", 100_00, 10_00, -100_00);
        assert_eq!((drained.used_ratio, drained.health), (None, BudgetHealth::Over));
    }

    #[test]
    fn future_and_past_months() {
        let future = status("2026-06", "2026-05-15", 300_00, 0, 0);
        assert_eq!((future.elapsed_ratio, future.daily_allowance_cents), (0.0, 10_00));
        assert_eq!(status("2026-04", "2026-05-15", 300_00, 100_00, 0).daily_allowance_cents, 0);
    }

    #[test]
    fn carry_accumulates_savings_and_debts() {
        assert_eq!(carryover(500_00, &[400_00, 650_00]), -50_00);
        assert_eq!(carryover(500_00, &[-20_00]), 500_00);
    }

    #[test]
    fn suggests_the_median_rounded_up() {
        assert_eq!(suggest_budget(&[812_34, 950_00, 700_10]), 820_00);
        assert_eq!(suggest_budget(&[100_00, 0, 200_00]), 150_00);
        assert_eq!(suggest_budget(&[]), 0);
    }
}
