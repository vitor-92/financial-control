//! What counts as income, spending and saving. The single source for every report, the UI and MCP:
//!  - excluded transactions and transfers never count;
//!  - an inflow in an expense category is a refund and nets against spending;
//!  - investment contributions are savings, not consumption.

use crate::categories::{Group, INVESTMENTS, Kind};
use crate::dates::month_of;
use crate::money::Cents;
use serde::Serialize;
use std::collections::BTreeMap;

pub const UNCATEGORIZED: &str = "sem-categoria";

/// Joined, report-ready view of a transaction.
#[derive(Debug, Clone)]
pub struct ReportTx {
    pub id: String,
    pub account_id: String,
    pub date: String,
    pub description: String,
    pub merchant_name: Option<String>,
    pub amount_cents: Cents,
    pub total_installments: Option<i64>,
    pub category_id: Option<String>,
    pub category_kind: Option<Kind>,
    pub category_group: Option<Group>,
    pub is_excluded: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flow {
    Income,
    Expense,
    Invested,
    Ignored,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub income_cents: Cents,
    /// Consumption, positive.
    pub expense_cents: Cents,
    /// Money moved into investments, positive.
    pub invested_cents: Cents,
    pub net_cents: Cents,
    /// (income - expenses) / income; `None` without income.
    pub savings_rate: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MonthSummary {
    pub month: String,
    #[serde(flatten)]
    pub summary: Summary,
}

pub fn classify(tx: &ReportTx) -> Flow {
    if tx.is_excluded || tx.category_kind == Some(Kind::Transfer) {
        return Flow::Ignored;
    }
    if tx.category_id.as_deref() == Some(INVESTMENTS) {
        return Flow::Invested;
    }
    match tx.category_kind {
        Some(Kind::Income) => Flow::Income,
        Some(_) => Flow::Expense,
        None if tx.amount_cents >= 0 => Flow::Income,
        None => Flow::Expense,
    }
}

pub fn summarize<'a>(txs: impl IntoIterator<Item = &'a ReportTx>) -> Summary {
    let mut s = Summary::default();
    for tx in txs {
        match classify(tx) {
            Flow::Income => s.income_cents += tx.amount_cents,
            Flow::Expense => s.expense_cents -= tx.amount_cents,
            Flow::Invested => s.invested_cents -= tx.amount_cents,
            Flow::Ignored => {}
        }
    }
    s.net_cents = s.income_cents - s.expense_cents;
    s.savings_rate = (s.income_cents > 0).then_some(s.net_cents as f64 / s.income_cents as f64);
    s
}

pub fn summarize_by_month(txs: &[ReportTx], months: Vec<String>) -> Vec<MonthSummary> {
    months
        .into_iter()
        .map(|month| MonthSummary { summary: summarize(txs.iter().filter(|t| month_of(&t.date) == month)), month })
        .collect()
}

/// Net spending per category (positive = spent).
pub fn spending_by_category<'a>(txs: impl IntoIterator<Item = &'a ReportTx>) -> BTreeMap<String, Cents> {
    let mut out = BTreeMap::new();
    for tx in txs.into_iter().filter(|t| classify(t) == Flow::Expense) {
        *out.entry(tx.category_id.clone().unwrap_or_else(|| UNCATEGORIZED.into())).or_default() -= tx.amount_cents;
    }
    out
}

/// Net spending of one 50/30/20 bucket, investments included.
pub fn spending_of_group(txs: &[ReportTx], group: Group) -> Cents {
    txs.iter()
        .filter(|t| matches!(classify(t), Flow::Expense | Flow::Invested))
        .filter(|t| t.category_group.unwrap_or(Group::Estilo) == group)
        .map(|t| -t.amount_cents)
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tx(amount_cents: Cents, category: Option<(&str, Group)>, is_excluded: bool) -> ReportTx {
        ReportTx {
            id: "t".into(),
            account_id: "a".into(),
            date: "2026-05-10".into(),
            description: "x".into(),
            merchant_name: None,
            amount_cents,
            total_installments: None,
            category_id: category.map(|c| c.0.into()),
            category_kind: category.map(|c| c.1.kind()),
            category_group: category.map(|c| c.1),
            is_excluded,
        }
    }

    fn sample() -> Vec<ReportTx> {
        vec![
            tx(10_000_00, Some(("salario", Group::Renda)), false),
            tx(-3_000_00, Some(("moradia", Group::Essencial)), false),
            tx(-500_00, Some(("restaurantes", Group::Estilo)), false),
            tx(50_00, Some(("restaurantes", Group::Estilo)), false), // refund
            tx(-1_000_00, Some(("investimentos", Group::Financeiro)), false),
            tx(-2_000_00, Some(("pagamento-fatura", Group::Transferencia)), false),
            tx(-999_00, Some(("compras", Group::Estilo)), true),
        ]
    }

    #[test]
    fn separates_income_consumption_and_investments() {
        assert_eq!(
            summarize(&sample()),
            Summary {
                income_cents: 10_000_00,
                expense_cents: 3_450_00,
                invested_cents: 1_000_00,
                net_cents: 6_550_00,
                savings_rate: Some(0.655)
            }
        );
        assert_eq!(summarize(&[]).savings_rate, None);
    }

    #[test]
    fn refunds_net_within_the_category() {
        assert_eq!(spending_by_category(&sample()).get("restaurantes"), Some(&450_00));
        assert_eq!(spending_of_group(&sample(), Group::Financeiro), 1_000_00);
    }

    #[test]
    fn uncategorized_follows_the_sign() {
        assert_eq!(classify(&tx(10, None, false)), Flow::Income);
        assert_eq!(classify(&tx(-10, None, false)), Flow::Expense);
    }

    #[test]
    fn buckets_by_month() {
        let months = summarize_by_month(&sample(), vec!["2026-04".into(), "2026-05".into()]);
        assert_eq!((months[0].summary.income_cents, months[1].summary.income_cents), (0, 10_000_00));
    }
}
