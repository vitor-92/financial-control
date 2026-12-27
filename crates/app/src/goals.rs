use crate::accounts::{found, get as get_account};
use crate::db::{new_id, touch};
use crate::error::{Result, invalid};
use crate::models::{Goal, GoalStatus, all};
use crate::validate;
use finance_core::goals::{GoalHealth, GoalInput, GoalProgress, goal_progress};
use finance_core::money::Cents;
use rusqlite::{Connection, params};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoalView {
    pub goal: Goal,
    pub saved_cents: Cents,
    pub linked_account_name: Option<String>,
    pub progress: GoalProgress,
}

pub fn list(conn: &Connection, include_archived: bool, today: &str) -> Result<Vec<GoalView>> {
    let sql = format!(
        "SELECT {}, coalesce(a.display_name, a.name), a.balance_cents
         FROM goals g LEFT JOIN accounts a ON a.id = g.linked_account_id
         WHERE ?1 OR g.status <> 'archived' ORDER BY g.priority, g.created_at",
        Goal::columns("g")
    );
    let rows = all(conn, &sql, [include_archived], |r| {
        Ok((Goal::read(r, 0)?, r.get::<_, Option<String>>(Goal::WIDTH)?, r.get::<_, Option<Cents>>(Goal::WIDTH + 1)?))
    })?;
    rows.into_iter()
        .map(|(goal, linked_account_name, balance)| {
            let monthly: Vec<(String, Cents)> = all(
                conn,
                "SELECT substr(date, 1, 7), sum(amount_cents) FROM goal_contributions WHERE goal_id = ?1
                 GROUP BY 1 ORDER BY 1",
                [&goal.id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            // A linked goal mirrors the account's balance; contributions only show its pace.
            let saved_cents = balance.unwrap_or_else(|| monthly.iter().map(|(_, cents)| cents).sum());
            let progress = goal_progress(&GoalInput {
                target_cents: goal.target_cents,
                saved_cents,
                target_date: goal.target_date.as_deref(),
                today,
                monthly_contributions: &monthly,
            });
            Ok(GoalView { goal, saved_cents, linked_account_name, progress })
        })
        .collect()
}

pub struct NewGoal<'a> {
    pub name: &'a str,
    pub icon: &'a str,
    pub color: &'a str,
    pub target_cents: Cents,
    pub target_date: Option<&'a str>,
    pub linked_account_id: Option<&'a str>,
    pub initial_cents: Cents,
}

pub fn create(conn: &Connection, input: &NewGoal<'_>, today: &str) -> Result<String> {
    if let Some(account) = input.linked_account_id
        && get_account(conn, account)?.is_none()
    {
        return invalid("Conta não encontrada.");
    }
    let id = new_id();
    conn.execute(
        "INSERT INTO goals (id, name, icon, color, target_cents, target_date, linked_account_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            id,
            validate::required(input.name, 80, "o nome da meta")?,
            validate::required(input.icon, 40, "o ícone")?,
            validate::color(input.color)?,
            validate::positive(input.target_cents, "O valor da meta")?,
            input.target_date.map(validate::date).transpose()?,
            input.linked_account_id
        ],
    )?;
    if input.initial_cents > 0 {
        insert_contribution(conn, &id, today, input.initial_cents, Some("Saldo inicial"))?;
    }
    Ok(id)
}

fn insert_contribution(conn: &Connection, goal: &str, date: &str, cents: Cents, note: Option<&str>) -> Result<()> {
    conn.execute(
        "INSERT INTO goal_contributions (id, goal_id, date, amount_cents, note) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![new_id(), goal, validate::date(date)?, cents, note],
    )?;
    Ok(())
}

/// Negative amounts are withdrawals. Reaching the target marks the goal as achieved.
pub fn contribute(conn: &Connection, goal: &str, cents: Cents, note: Option<&str>, today: &str) -> Result<()> {
    if cents == 0 {
        return invalid("Informe um valor diferente de zero.");
    }
    let known = conn.query_row("SELECT count(*) FROM goals WHERE id = ?1", [goal], |r| r.get::<_, i64>(0))?;
    found(known as usize, MISSING)?;
    insert_contribution(conn, goal, today, cents, validate::optional(note, 200, "a nota")?.as_deref())?;
    let reached = list(conn, false, today)?
        .into_iter()
        .any(|v| v.goal.id == goal && v.goal.status == GoalStatus::Active && v.progress.health == GoalHealth::Done);
    if reached { set_status(conn, goal, GoalStatus::Achieved) } else { Ok(()) }
}

const MISSING: &str = "Meta não encontrada.";

pub fn set_status(conn: &Connection, id: &str, status: GoalStatus) -> Result<()> {
    found(touch(conn, "goals", id, "status = ?2", &[&status.as_str()])?, MISSING)
}

pub fn delete(conn: &Connection, id: &str) -> Result<()> {
    found(conn.execute("DELETE FROM goals WHERE id = ?1", [id])?, MISSING)
}

/// What the active goals with a deadline need each month; part of "seguro para gastar".
pub fn planned_monthly_savings(goals: &[GoalView]) -> Cents {
    goals.iter().filter(|v| v.goal.status == GoalStatus::Active).filter_map(|v| v.progress.required_monthly_cents).sum()
}
