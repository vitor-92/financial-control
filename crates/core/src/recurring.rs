//! Detects subscriptions, bills and salaries. The heuristic is deliberately explainable:
//!  1. group by merchant and direction;
//!  2. the median interval must fit a known cadence;
//!  3. at least 70% of the intervals must fall within that cadence's tolerance;
//!  4. amounts must be reasonably stable (bills vary, subscriptions don't).
//!
//! Installment purchases are finite, so they are left out.

use crate::cashflow::ReportTx;
use crate::dates::{add_days, add_months, day_of, days_in_month, diff_days, month_of};
use crate::money::{Cents, round_half_up};
use crate::text::{merchant_key, prettify};
use crate::{rules::Direction, text_enum};
use serde::Serialize;
use std::collections::BTreeMap;

text_enum!(Cadence {
    Weekly = "semanal",
    Biweekly = "quinzenal",
    Monthly = "mensal",
    Bimonthly = "bimestral",
    Yearly = "anual",
});

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringSeries {
    pub key: String,
    pub label: String,
    pub cadence: Cadence,
    pub direction: Direction,
    pub average_amount_cents: Cents,
    pub last_amount_cents: Cents,
    pub last_date: String,
    pub next_date: String,
    pub occurrences: usize,
    /// 0..1: how regular both the interval and the amount are.
    pub confidence: f64,
    pub is_active: bool,
    pub category_id: Option<String>,
}

struct CadenceSpec {
    cadence: Cadence,
    days: i64,
    tolerance: i64,
    min_occurrences: usize,
}

const CADENCES: [CadenceSpec; 5] = [
    CadenceSpec { cadence: Cadence::Weekly, days: 7, tolerance: 2, min_occurrences: 4 },
    CadenceSpec { cadence: Cadence::Biweekly, days: 14, tolerance: 3, min_occurrences: 3 },
    CadenceSpec { cadence: Cadence::Monthly, days: 30, tolerance: 5, min_occurrences: 3 },
    CadenceSpec { cadence: Cadence::Bimonthly, days: 61, tolerance: 7, min_occurrences: 3 },
    CadenceSpec { cadence: Cadence::Yearly, days: 365, tolerance: 20, min_occurrences: 2 },
];

const MIN_REGULARITY: f64 = 0.7;
const MAX_AMOUNT_VARIATION: f64 = 0.35;

fn median(values: &[i64]) -> f64 {
    let mut sorted = values.to_vec();
    sorted.sort_unstable();
    let mid = sorted.len() / 2;
    if sorted.len() % 2 == 1 { sorted[mid] as f64 } else { (sorted[mid - 1] + sorted[mid]) as f64 / 2.0 }
}

fn coefficient_of_variation(values: &[Cents]) -> f64 {
    let n = values.len() as f64;
    let mean = values.iter().sum::<Cents>() as f64 / n;
    if mean == 0.0 {
        return 0.0;
    }
    let variance = values.iter().map(|v| (*v as f64 - mean).powi(2)).sum::<f64>() / n;
    variance.sqrt() / mean.abs()
}

fn next_occurrence(last: &str, cadence: Cadence, interval_days: f64) -> String {
    let step = match cadence {
        Cadence::Monthly => 1,
        Cadence::Bimonthly => 2,
        Cadence::Yearly => 12,
        Cadence::Weekly | Cadence::Biweekly => return add_days(last, round_half_up(interval_days)),
    };
    let month = add_months(month_of(last), step);
    let day = day_of(last).min(days_in_month(&month));
    format!("{month}-{day:02}")
}

fn detect(key: String, direction: Direction, txs: &[&ReportTx], today: &str) -> Option<RecurringSeries> {
    // Same-day charges (e.g. split ones) are one occurrence.
    let mut by_day: BTreeMap<&str, (Cents, &ReportTx)> = BTreeMap::new();
    for tx in txs {
        by_day.entry(&tx.date).or_insert((0, tx)).0 += tx.amount_cents;
    }
    let days: Vec<&str> = by_day.keys().copied().collect();
    let (last_day, (_, last_tx)) = by_day.last_key_value()?;
    let intervals: Vec<i64> = days.windows(2).map(|w| diff_days(w[1], w[0])).collect();
    if intervals.is_empty() {
        return None;
    }
    let typical = median(&intervals);
    let fit = CADENCES.iter().find(|c| (typical - c.days as f64).abs() <= c.tolerance as f64)?;
    let in_tolerance = intervals.iter().filter(|i| (*i - fit.days).abs() as f64 <= fit.tolerance as f64 * 1.5).count();
    let regular = in_tolerance as f64 / intervals.len() as f64;
    let amounts: Vec<Cents> = by_day.values().map(|(cents, _)| cents.abs()).collect();
    let variation = coefficient_of_variation(&amounts);
    if days.len() < fit.min_occurrences || regular < MIN_REGULARITY || variation > MAX_AMOUNT_VARIATION {
        return None;
    }

    let sign = if direction == Direction::Out { -1 } else { 1 };
    let maturity = (days.len() as f64 / (fit.min_occurrences + 2) as f64).min(1.0);
    let mut votes: Vec<(&str, usize)> = Vec::new();
    for id in txs.iter().filter_map(|t| t.category_id.as_deref()) {
        match votes.iter_mut().find(|(known, _)| *known == id) {
            Some((_, n)) => *n += 1,
            None => votes.push((id, 1)),
        }
    }
    // First seen wins a tie.
    let category_id = votes.iter().rev().max_by_key(|(_, n)| n).map(|(id, _)| (*id).to_owned());

    Some(RecurringSeries {
        key,
        label: prettify(label_source(last_tx)),
        cadence: fit.cadence,
        direction,
        average_amount_cents: sign * round_half_up(amounts.iter().sum::<Cents>() as f64 / amounts.len() as f64),
        last_amount_cents: sign * amounts.last()?,
        last_date: (*last_day).to_owned(),
        next_date: next_occurrence(last_day, fit.cadence, typical),
        occurrences: days.len(),
        confidence: round_half_up(regular * (1.0 - variation) * maturity * 100.0) as f64 / 100.0,
        is_active: diff_days(today, last_day) <= fit.days + fit.tolerance * 2,
        category_id,
    })
}

fn label_source(tx: &ReportTx) -> &str {
    tx.merchant_name.as_deref().filter(|m| !m.is_empty()).unwrap_or(&tx.description)
}

/// Series ordered by next occurrence.
pub fn detect_recurring<'a>(txs: impl IntoIterator<Item = &'a ReportTx>, today: &str) -> Vec<RecurringSeries> {
    let mut groups: BTreeMap<(String, bool), Vec<&ReportTx>> = BTreeMap::new();
    for tx in txs {
        if tx.amount_cents == 0 || tx.total_installments.unwrap_or(0) > 1 {
            continue;
        }
        let key = merchant_key(label_source(tx));
        if !key.is_empty() {
            groups.entry((key, tx.amount_cents < 0)).or_default().push(tx);
        }
    }
    let mut series: Vec<RecurringSeries> = groups
        .into_iter()
        .filter_map(|((merchant, out), list)| {
            let direction = if out { Direction::Out } else { Direction::In };
            detect(format!("{direction}:{merchant}"), direction, &list, today)
        })
        .collect();
    series.sort_by(|a, b| a.next_date.cmp(&b.next_date));
    series
}

/// Any cadence as a monthly amount ("custo fixo mensal").
pub fn monthly_equivalent(cadence: Cadence, average_amount: Cents) -> Cents {
    let factor = match cadence {
        Cadence::Weekly => 52.0 / 12.0,
        Cadence::Biweekly => 26.0 / 12.0,
        Cadence::Monthly => 1.0,
        Cadence::Bimonthly => 0.5,
        Cadence::Yearly => 1.0 / 12.0,
    };
    round_half_up(average_amount as f64 * factor)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tx(date: &str, amount_cents: Cents, description: &str) -> ReportTx {
        ReportTx {
            id: format!("{date}{description}"),
            account_id: "a".into(),
            date: date.into(),
            description: description.into(),
            merchant_name: None,
            amount_cents,
            total_installments: None,
            category_id: None,
            category_kind: None,
            category_group: None,
            is_excluded: false,
        }
    }

    fn series(dates: &[&str], cents: Cents, description: &str, today: &str) -> Vec<RecurringSeries> {
        let txs: Vec<_> = dates.iter().map(|d| tx(d, cents, description)).collect();
        detect_recurring(&txs, today)
    }

    #[test]
    fn finds_a_monthly_subscription() {
        let found =
            series(&["2026-01-08", "2026-02-08", "2026-03-09", "2026-04-08"], -5590, "NETFLIX.COM", "2026-04-20");
        assert_eq!(found.len(), 1);
        let s = &found[0];
        assert_eq!((s.cadence, s.direction, s.average_amount_cents), (Cadence::Monthly, Direction::Out, -5590));
        assert_eq!((s.next_date.as_str(), s.is_active), ("2026-05-08", true));
    }

    #[test]
    fn end_of_month_charges_stay_in_the_month() {
        let found = series(&["2025-11-30", "2025-12-31", "2026-01-31"], -100, "ALUGUEL", "2026-02-01");
        assert_eq!(found[0].next_date, "2026-02-28");
    }

    #[test]
    fn detects_salary() {
        let found =
            series(&["2026-01-05", "2026-02-05", "2026-03-05"], 8_000_00, "TED SALARIO ACME LTDA", "2026-03-10");
        assert_eq!(found[0].direction, Direction::In);
    }

    #[test]
    fn ignores_irregular_merchants() {
        let txs = [
            tx("2026-01-02", -3000, "PADARIA"),
            tx("2026-01-05", -1200, "PADARIA"),
            tx("2026-02-20", -9000, "PADARIA"),
            tx("2026-02-21", -500, "PADARIA"),
        ];
        assert!(detect_recurring(&txs, "2026-03-01").is_empty());
    }

    #[test]
    fn excludes_installments() {
        let txs: Vec<_> = ["2026-01-10", "2026-02-10", "2026-03-10"]
            .iter()
            .map(|d| ReportTx { total_installments: Some(10), ..tx(d, -30000, "LOJA TV") })
            .collect();
        assert!(detect_recurring(&txs, "2026-03-15").is_empty());
    }

    #[test]
    fn stopped_series_are_inactive() {
        assert!(!series(&["2025-06-01", "2025-07-01", "2025-08-01"], -2990, "SPOTIFY", "2026-03-01")[0].is_active);
    }

    #[test]
    fn normalizes_to_monthly() {
        assert_eq!(monthly_equivalent(Cadence::Yearly, -120_00), -10_00);
        assert_eq!(monthly_equivalent(Cadence::Weekly, -100_00), -433_33);
    }
}
