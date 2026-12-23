//! Read models that combine the domain calculations; the window and the MCP server use the same.
//!
//! Views of what happened (cash flow, categories, recurring, net worth, review) accept a scope.
//! Plans (budgets, goals, 50/30/20, safe to spend) are about the household: always every account.

use crate::accounts::{self, AccountIds, AccountRow, NetWorth, in_scope, net_worth};
use crate::budgets::{self, BudgetView};
use crate::categories;
use crate::error::Result;
use crate::goals::{self, GoalView, planned_monthly_savings};
use crate::models::{AccountType, Category};
use crate::scope::brand;
use crate::settings;
use crate::transactions::{count_needs_review, for_reports};
use finance_core::cashflow::{
    MonthSummary, ReportTx, Summary, spending_by_category, spending_of_group, summarize, summarize_by_month,
};
use finance_core::categories::{CARD_BILL, Group, Kind};
use finance_core::dates::{add_months, month_of, month_range, months_between};
use finance_core::goals::months_to_target;
use finance_core::institutions::Branding;
use finance_core::money::{Cents, round_half_up};
use finance_core::planner::{
    GroupSpending, Reserve, SafeToSpend, SafeToSpendInput, SplitAnalysis, analyze_split, emergency_reserve,
    safe_to_spend,
};
use finance_core::recurring::{RecurringSeries, detect_recurring, monthly_equivalent};
use finance_core::rules::Direction;
use rusqlite::Connection;
use serde::Serialize;
use std::collections::HashMap;

fn in_months(conn: &Connection, from: &str, to: &str, ids: AccountIds<'_>) -> Result<Vec<ReportTx>> {
    for_reports(conn, &month_range(from).start, &month_range(to).end, ids)
}

pub fn cashflow_series(conn: &Connection, end: &str, months: i32, ids: AccountIds<'_>) -> Result<Vec<MonthSummary>> {
    let start = add_months(end, 1 - months);
    Ok(summarize_by_month(&in_months(conn, &start, end, ids)?, months_between(&start, end)))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategorySpending {
    pub category_id: String,
    pub name: String,
    pub color: String,
    pub icon: String,
    pub group: Group,
    pub spent_cents: Cents,
    pub share: f64,
    pub previous_cents: Cents,
}

pub fn category_breakdown(conn: &Connection, month: &str, ids: AccountIds<'_>) -> Result<Vec<CategorySpending>> {
    let previous_month = add_months(month, -1);
    let spent = spending_by_category(&in_months(conn, month, month, ids)?);
    let previous = spending_by_category(&in_months(conn, &previous_month, &previous_month, ids)?);
    let categories: HashMap<String, Category> =
        categories::list(conn)?.into_iter().map(|c| (c.id.clone(), c)).collect();
    let total: Cents = spent.values().filter(|c| **c > 0).sum();
    let mut rows: Vec<CategorySpending> = spent
        .into_iter()
        .filter(|(_, cents)| *cents > 0)
        .map(|(id, cents)| {
            let category = categories.get(&id);
            let text = |pick: fn(&Category) -> &String, otherwise: &str| {
                category.map_or_else(|| otherwise.to_owned(), |c| pick(c).clone())
            };
            CategorySpending {
                name: text(|c| &c.name, "Sem categoria"),
                color: text(|c| &c.color, "#9ca3af"),
                icon: text(|c| &c.icon, "circle-help"),
                group: category.map_or(Group::Estilo, |c| c.group),
                spent_cents: cents,
                share: cents as f64 / total as f64,
                previous_cents: previous.get(&id).copied().unwrap_or(0),
                category_id: id,
            }
        })
        .collect();
    rows.sort_by_key(|r| std::cmp::Reverse(r.spent_cents));
    Ok(rows)
}

#[derive(Debug, Serialize)]
pub struct AccountFlow {
    #[serde(flatten)]
    pub row: AccountRow,
    pub brand: Option<Branding>,
    pub summary: Summary,
}

/// One row per account in scope; the rows add up to the consolidated summary.
pub fn account_breakdown(conn: &Connection, month: &str, ids: AccountIds<'_>) -> Result<Vec<AccountFlow>> {
    let txs = in_months(conn, month, month, ids)?;
    Ok(accounts::list(conn, false)?
        .into_iter()
        .filter(|row| in_scope(ids, &row.account.id))
        .map(|row| AccountFlow {
            brand: row.connection.as_ref().map(brand),
            summary: summarize(txs.iter().filter(|t| t.account_id == row.account.id)),
            row,
        })
        .collect())
}

pub fn recurring(conn: &Connection, today: &str, ids: AccountIds<'_>) -> Result<Vec<RecurringSeries>> {
    let from = format!("{}-01", add_months(month_of(today), -13));
    let txs = for_reports(conn, &from, today, ids)?;
    Ok(detect_recurring(txs.iter().filter(|t| !t.is_excluded && t.category_kind != Some(Kind::Transfer)), today))
}

/// The user's own figure, or the average of the last 3 closed months that had income.
pub fn expected_monthly_income(conn: &Connection, month: &str) -> Result<Cents> {
    let explicit = settings::expected_income(conn)?;
    if explicit > 0 {
        return Ok(explicit);
    }
    let series = cashflow_series(conn, &add_months(month, -1), 3, None)?;
    let income: Vec<Cents> = series.iter().map(|m| m.summary.income_cents).filter(|c| *c > 0).collect();
    Ok(average(income.iter().sum(), income.len()))
}

fn average(total: Cents, count: usize) -> Cents {
    if count == 0 { 0 } else { round_half_up(total as f64 / count as f64) }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Planning {
    pub split: SplitAnalysis,
    pub safe: SafeToSpend,
    pub upcoming: Vec<RecurringSeries>,
    pub fixed_monthly_cents: Cents,
    pub reserve: Reserve,
    /// Monthly card bills when no card account exists: spending the numbers cannot see.
    pub unseen_card_cents: Cents,
    pub average_income_cents: Cents,
    pub expected_income_setting_cents: Cents,
    /// Spending on wants above its share of the split.
    pub lifestyle_excess_cents: Cents,
    /// What is left of the average income after needs and wants.
    pub monthly_savings_cents: Cents,
    /// Months to build the ideal reserve saving that, with a conservative yield.
    pub months_to_reserve: Option<u32>,
}

/// About 100% of the CDI, a month.
const RESERVE_YIELD: f64 = 0.008;

/// 50/30/20 over the last 3 closed months, which is a stabler picture than the current one.
pub fn planning(conn: &Connection, month: &str, today: &str) -> Result<Planning> {
    let txs = in_months(conn, &add_months(month, -3), &add_months(month, -1), None)?;
    let monthly = |group| average(spending_of_group(&txs, group), 3);
    let (essential, lifestyle) = (monthly(Group::Essencial), monthly(Group::Estilo));
    let average_income_cents = average(summarize(&txs).income_cents, 3);
    let split = analyze_split(
        average_income_cents,
        GroupSpending { essencial: essential, estilo: lifestyle, financeiro: monthly(Group::Financeiro) },
        settings::split_target(conn)?,
    );

    let current = summarize(&in_months(conn, month, month, None)?);
    let bills: Vec<RecurringSeries> =
        recurring(conn, today, None)?.into_iter().filter(|r| r.is_active && r.direction == Direction::Out).collect();
    let fixed_monthly_cents =
        -bills.iter().map(|r| monthly_equivalent(r.cadence, r.average_amount_cents)).sum::<Cents>();
    let is_current = month_of(today) == month;
    let upcoming: Vec<RecurringSeries> = bills
        .into_iter()
        .filter(|r| month_of(&r.next_date) == month && (!is_current || r.next_date.as_str() >= today))
        .collect();
    let safe = safe_to_spend(SafeToSpendInput {
        expected_income_cents: expected_monthly_income(conn, month)?,
        received_income_cents: current.income_cents,
        spent_cents: current.expense_cents,
        upcoming_bills_cents: -upcoming.iter().map(|r| r.average_amount_cents).sum::<Cents>(),
        planned_savings_cents: planned_monthly_savings(&goals::list(conn, false, today)?),
    });

    let has_card = accounts::list(conn, false)?.iter().any(|r| r.account.r#type == AccountType::Credit);
    let bills_paid: Cents = txs
        .iter()
        .filter(|t| t.category_id.as_deref() == Some(CARD_BILL) && !t.is_excluded)
        .map(|t| t.amount_cents)
        .sum();
    let reserve = emergency_reserve(essential, fixed_monthly_cents);
    let monthly_savings_cents = (average_income_cents - essential - lifestyle).max(0);
    let excess = split.lines.iter().find(|l| l.group == Group::Estilo).map_or(0, |l| l.delta_cents.max(0));
    Ok(Planning {
        lifestyle_excess_cents: excess,
        monthly_savings_cents,
        months_to_reserve: months_to_target(reserve.target_cents, monthly_savings_cents, RESERVE_YIELD),
        split,
        safe,
        upcoming,
        fixed_monthly_cents,
        reserve,
        unseen_card_cents: if has_card { 0 } else { -average(bills_paid, 3) },
        average_income_cents,
        expected_income_setting_cents: settings::expected_income(conn)?,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dashboard {
    pub month: String,
    pub summary: Summary,
    pub series: Vec<MonthSummary>,
    pub categories: Vec<CategorySpending>,
    pub net_worth: NetWorth,
    pub accounts: Vec<AccountFlow>,
    pub review_count: i64,
    pub budgets: Vec<BudgetView>,
    pub goals: Vec<GoalView>,
    pub planning: Planning,
}

pub fn dashboard(conn: &Connection, month: &str, today: &str, ids: AccountIds<'_>) -> Result<Dashboard> {
    Ok(Dashboard {
        month: month.to_owned(),
        summary: summarize(&in_months(conn, month, month, ids)?),
        series: cashflow_series(conn, month, 6, ids)?,
        categories: category_breakdown(conn, month, ids)?,
        net_worth: net_worth(conn, ids)?,
        accounts: account_breakdown(conn, month, ids)?,
        review_count: count_needs_review(conn, ids)?,
        budgets: budgets::list(conn, month, today)?,
        goals: goals::list(conn, false, today)?,
        planning: planning(conn, month, today)?,
    })
}
