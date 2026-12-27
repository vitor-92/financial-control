use crate::accounts::found;
use crate::categories::must_exist;
use crate::clock::now_iso;
use crate::db::new_id;
use crate::error::{Result, invalid};
use crate::models::{Budget, Category, all, first};
use crate::transactions::for_reports;
use crate::validate;
use finance_core::budgets::{BudgetInput, BudgetStatus, budget_status, carryover, suggest_budget};
use finance_core::cashflow::spending_by_category;
use finance_core::categories::Kind;
use finance_core::dates::{add_months, month_of, month_range, months_between};
use finance_core::money::Cents;
use rusqlite::{Connection, params};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetView {
    pub budget: Budget,
    pub category: Category,
    pub spent_cents: Cents,
    pub carryover_cents: Cents,
    pub status: BudgetStatus,
}

/// Spending per month and category, from a single query.
struct Spending(HashMap<String, BTreeMap<String, Cents>>);

impl Spending {
    fn between(conn: &Connection, from: &str, to: &str) -> Result<Self> {
        let txs = for_reports(conn, &month_range(from).start, &month_range(to).end, None)?;
        let by_month = months_between(from, to).into_iter().map(|m| {
            let spent = spending_by_category(txs.iter().filter(|t| month_of(&t.date) == m));
            (m, spent)
        });
        Ok(Self(by_month.collect()))
    }

    fn of(&self, month: &str, category: &str) -> Cents {
        self.0.get(month).and_then(|m| m.get(category)).copied().unwrap_or(0)
    }
}

pub fn list(conn: &Connection, month: &str, today: &str) -> Result<Vec<BudgetView>> {
    let sql = format!(
        "SELECT {}, {} FROM budgets b JOIN categories c ON c.id = b.category_id ORDER BY c.sort_order",
        Budget::columns("b"),
        Category::columns("c")
    );
    let rows = all(conn, &sql, [], |r| Ok((Budget::read(r, 0)?, Category::read(r, Budget::WIDTH)?)))?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    // Rollover covers the closed months since the budget was created, at most 12.
    let lookback = add_months(month, -12);
    let spending = Spending::between(conn, &lookback, month)?;
    Ok(rows
        .into_iter()
        .map(|(budget, category)| {
            let spent_cents = spending.of(month, &category.id);
            let start = month_of(&budget.created_at).max(&lookback);
            let carryover_cents = if budget.rollover && start < month {
                let closed: Vec<Cents> = months_between(start, &add_months(month, -1))
                    .iter()
                    .map(|m| spending.of(m, &category.id))
                    .collect();
                carryover(budget.amount_cents, &closed)
            } else {
                0
            };
            let status = budget_status(&BudgetInput {
                month,
                today,
                limit_cents: budget.amount_cents,
                spent_cents,
                carryover_cents,
            });
            BudgetView { budget, category, spent_cents, carryover_cents, status }
        })
        .collect())
}

pub fn rolls_over(conn: &Connection, category_id: &str) -> Result<bool> {
    let current = first(conn, "SELECT rollover FROM budgets WHERE category_id = ?1", [category_id], |r| r.get(0))?;
    Ok(current.unwrap_or(false))
}

pub fn upsert(conn: &Connection, category_id: &str, amount: Cents, rollover: bool) -> Result<()> {
    validate::positive(amount, "O limite")?;
    if must_exist(conn, category_id)?.kind != Kind::Expense {
        return invalid("Orçamentos só se aplicam a categorias de despesa.");
    }
    conn.execute(
        "INSERT INTO budgets (id, category_id, amount_cents, rollover) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (category_id) DO UPDATE SET
           amount_cents = excluded.amount_cents, rollover = excluded.rollover, updated_at = ?5",
        params![new_id(), category_id, amount, rollover, now_iso()],
    )?;
    Ok(())
}

pub fn delete(conn: &Connection, category_id: &str) -> Result<()> {
    found(conn.execute("DELETE FROM budgets WHERE category_id = ?1", [category_id])?, "Orçamento não encontrado.")
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    pub category: Category,
    pub history: Vec<Cents>,
    pub suggested_cents: Cents,
}

/// Limits for expense categories with history in the last 3 closed months and no budget yet.
pub fn suggestions(conn: &Connection, month: &str) -> Result<Vec<Suggestion>> {
    let (from, to) = (add_months(month, -3), add_months(month, -1));
    let spending = Spending::between(conn, &from, &to)?;
    let sql = format!(
        "SELECT {} FROM categories c WHERE c.kind = 'expense'
         AND NOT EXISTS (SELECT 1 FROM budgets b WHERE b.category_id = c.id) ORDER BY c.sort_order",
        Category::columns("c")
    );
    let categories = all(conn, &sql, [], |r| Category::read(r, 0))?;
    Ok(categories
        .into_iter()
        .map(|category| {
            let history: Vec<Cents> = months_between(&from, &to).iter().map(|m| spending.of(m, &category.id)).collect();
            Suggestion { suggested_cents: suggest_budget(&history), category, history }
        })
        .filter(|s| s.suggested_cents > 0)
        .collect())
}
