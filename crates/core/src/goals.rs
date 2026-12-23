//! Savings goals: progress, pace and projection.

use crate::dates::{add_months, month_of, months_until};
use crate::money::{Cents, round_half_up};
use crate::text_enum;
use serde::Serialize;

text_enum!(GoalHealth {
    Done = "concluida",
    OnTrack = "no-ritmo",
    Late = "atrasada",
    NoDeadline = "sem-prazo",
    NoContributions = "sem-aportes",
});

pub struct GoalInput<'a> {
    pub target_cents: Cents,
    pub saved_cents: Cents,
    pub target_date: Option<&'a str>,
    pub today: &'a str,
    /// (month, amount) in any order; used to estimate the saving pace.
    pub monthly_contributions: &'a [(String, Cents)],
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalProgress {
    pub progress_ratio: f64,
    pub remaining_cents: Cents,
    pub months_left: Option<i64>,
    /// Contribution needed per month from now on to meet the date.
    pub required_monthly_cents: Option<Cents>,
    /// Average contribution over the last three months.
    pub average_monthly_cents: Cents,
    /// Month in which the goal is reached at the current pace.
    pub projected_month: Option<String>,
    pub health: GoalHealth,
}

const PACE_WINDOW: i32 = 3;

fn div_ceil(value: Cents, by: Cents) -> Cents {
    value.div_euclid(by) + Cents::from(value.rem_euclid(by) != 0)
}

pub fn goal_progress(input: &GoalInput<'_>) -> GoalProgress {
    let remaining = (input.target_cents - input.saved_cents).max(0);
    let progress_ratio =
        if input.target_cents > 0 { (input.saved_cents as f64 / input.target_cents as f64).min(1.0) } else { 1.0 };

    let current = month_of(input.today);
    let window_start = add_months(current, 1 - PACE_WINDOW);
    let recent: Cents = input
        .monthly_contributions
        .iter()
        .filter(|(month, _)| (window_start.as_str()..=current).contains(&month.as_str()))
        .map(|(_, cents)| cents)
        .sum();
    let average = round_half_up(recent as f64 / f64::from(PACE_WINDOW)).max(0);

    let months_left = input.target_date.map(|date| months_until(input.today, date));
    let required = months_left.map(|months| if months == 0 { remaining } else { div_ceil(remaining, months) });
    let projected_month = if remaining == 0 {
        Some(current.to_owned())
    } else if average > 0 {
        i32::try_from(div_ceil(remaining, average)).ok().filter(|m| *m <= 1200).map(|m| add_months(current, m))
    } else {
        None
    };

    let health = match required {
        _ if remaining == 0 => GoalHealth::Done,
        _ if average == 0 => GoalHealth::NoContributions,
        None => GoalHealth::NoDeadline,
        Some(required) if average >= required => GoalHealth::OnTrack,
        Some(_) => GoalHealth::Late,
    };

    GoalProgress {
        progress_ratio,
        remaining_cents: remaining,
        months_left,
        required_monthly_cents: required,
        average_monthly_cents: average,
        projected_month,
        health,
    }
}

/// Months to reach `target` from zero saving `monthly`, with a monthly yield (0.008 is about 100%
/// of the CDI). `None` when it is never reached within 100 years.
pub fn months_to_target(target: Cents, monthly: Cents, monthly_yield: f64) -> Option<u32> {
    let mut balance = 0.0;
    (0..=1200).find(|month| {
        if *month > 0 {
            balance = balance * (1.0 + monthly_yield) + monthly as f64;
        }
        balance >= target as f64
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn progress(saved: Cents, contributions: &[(&str, Cents)]) -> GoalProgress {
        let monthly: Vec<_> = contributions.iter().map(|(m, c)| ((*m).to_owned(), *c)).collect();
        goal_progress(&GoalInput {
            target_cents: 12_000_00,
            saved_cents: saved,
            target_date: Some("2027-06-10"),
            today: "2026-06-10",
            monthly_contributions: &monthly,
        })
    }

    #[test]
    fn computes_the_required_contribution() {
        let p = progress(3_000_00, &[]);
        assert_eq!((p.months_left, p.required_monthly_cents), (Some(12), Some(750_00)));
        assert_eq!((p.health, p.projected_month), (GoalHealth::NoContributions, None));
    }

    #[test]
    fn on_track_when_the_pace_covers_the_requirement() {
        let p =
            progress(3_000_00, &[("2026-04", 800_00), ("2026-05", 800_00), ("2026-06", 800_00), ("2025-01", 9_999_00)]);
        assert_eq!((p.average_monthly_cents, p.health), (800_00, GoalHealth::OnTrack));
        assert_eq!(p.projected_month.as_deref(), Some("2027-06")); // 9000 / 800 = 11.25 -> 12 deposits
    }

    #[test]
    fn late_below_the_requirement() {
        assert_eq!(progress(3_000_00, &[("2026-06", 300_00)]).health, GoalHealth::Late);
    }

    #[test]
    fn done_when_saved_reaches_the_target() {
        let p = progress(12_500_00, &[]);
        assert_eq!((p.health, p.progress_ratio, p.remaining_cents), (GoalHealth::Done, 1.0, 0));
    }

    #[test]
    fn due_now_needs_everything_and_no_deadline_needs_nothing() {
        let input = |target_date| GoalInput {
            target_cents: 1000,
            saved_cents: 400,
            target_date,
            today: "2026-06-10",
            monthly_contributions: &[],
        };
        assert_eq!(goal_progress(&input(Some("2026-06-01"))).required_monthly_cents, Some(600));
        assert_eq!(goal_progress(&input(None)).required_monthly_cents, None);
    }

    #[test]
    fn simulates_saving_with_a_yield() {
        assert_eq!(months_to_target(24_000_00, 1_000_00, 0.0), Some(24));
        assert!(months_to_target(24_000_00, 1_000_00, 0.01).unwrap() < 24);
        assert_eq!(months_to_target(0, 0, 0.0), Some(0));
        assert_eq!(months_to_target(1_00, 0, 0.008), None);
    }
}
