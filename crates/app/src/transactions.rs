use crate::accounts::{AccountIds, found, get as get_account};
use crate::categories::must_exist;
use crate::clock::now_iso;
use crate::db::{new_id, touch};
use crate::error::{Result, invalid};
use crate::models::{AccountType, Category, Connection as Bank, Source, Transaction, all, get};
use crate::scope::brand;
use crate::validate;
use finance_core::cashflow::{ReportTx, UNCATEGORIZED};
use finance_core::dates::month_range;
use finance_core::money::{Cents, MAX_CENTS};
use finance_core::rules::Direction;
use rusqlite::types::Value;
use rusqlite::{Connection, params, params_from_iter};
use serde::Serialize;

#[derive(Debug, Clone, Default)]
pub struct Filters<'a> {
    pub month: Option<&'a str>,
    pub from: Option<&'a str>,
    pub to: Option<&'a str>,
    pub account_ids: AccountIds<'a>,
    /// Category id, or [`UNCATEGORIZED`].
    pub category_id: Option<&'a str>,
    pub search: Option<&'a str>,
    pub needs_review: Option<bool>,
    pub direction: Option<Direction>,
    pub limit: usize,
}

/// SQL conditions with their values, always bound as parameters.
#[derive(Default)]
struct Where {
    clauses: Vec<String>,
    values: Vec<Value>,
}

impl Where {
    fn add(&mut self, clause: &str, values: impl IntoIterator<Item = String>) {
        self.clauses.push(clause.to_owned());
        self.values.extend(values.into_iter().map(Value::Text));
    }

    fn accounts(&mut self, ids: AccountIds<'_>) {
        // An empty scope matches nothing: `IN ()` is valid in SQLite and always false.
        if let Some(ids) = ids {
            let slots = vec!["?"; ids.len()].join(", ");
            self.add(&format!("t.account_id IN ({slots})"), ids.iter().cloned());
        }
    }

    fn sql(&self) -> String {
        if self.clauses.is_empty() { "1".into() } else { self.clauses.join(" AND ") }
    }
}

fn conditions(f: &Filters<'_>) -> Result<Where> {
    let mut w = Where::default();
    if let Some(month) = f.month {
        let range = month_range(validate::month(month)?);
        w.add("t.date BETWEEN ? AND ?", [range.start, range.end]);
    }
    if let Some(from) = f.from {
        w.add("t.date >= ?", [validate::date(from)?.to_owned()]);
    }
    if let Some(to) = f.to {
        w.add("t.date <= ?", [validate::date(to)?.to_owned()]);
    }
    w.accounts(f.account_ids);
    match f.category_id {
        Some(UNCATEGORIZED) => w.add("t.category_id IS NULL", []),
        Some(id) => w.add("t.category_id = ?", [id.to_owned()]),
        None => {}
    }
    if let Some(review) = f.needs_review {
        w.add(if review { "t.needs_review = 1" } else { "t.needs_review = 0" }, []);
    }
    match f.direction {
        Some(Direction::In) => w.add("t.amount_cents > 0", []),
        Some(Direction::Out) => w.add("t.amount_cents < 0", []),
        _ => {}
    }
    if let Some(search) = f.search.map(|s| s.replace(['%', '_'], "")).filter(|s| !s.trim().is_empty()) {
        let pattern = format!("%{}%", search.trim());
        w.add(
            "(t.description LIKE ? OR t.merchant_name LIKE ? OR t.description_raw LIKE ? OR t.notes LIKE ?)",
            [pattern.clone(), pattern.clone(), pattern.clone(), pattern],
        );
    }
    Ok(w)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Institution {
    pub name: String,
    pub image_url: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionRow {
    pub tx: Transaction,
    pub account_name: String,
    pub account_type: AccountType,
    pub category: Option<Category>,
    pub institution: Option<Institution>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransactionPage {
    pub rows: Vec<TransactionRow>,
    /// Totals of the whole filter, not only of the rows returned.
    pub total: i64,
    pub net_cents: Cents,
}

pub fn list(conn: &Connection, filters: &Filters<'_>) -> Result<TransactionPage> {
    let w = conditions(filters)?;
    let condition = w.sql();
    let sql = format!(
        "SELECT {}, coalesce(a.display_name, a.name), a.type, {}, {}
         FROM transactions t
         JOIN accounts a ON a.id = t.account_id
         LEFT JOIN categories c ON c.id = t.category_id
         LEFT JOIN connections b ON b.id = a.connection_id
         WHERE {condition} ORDER BY t.date DESC, t.created_at DESC, t.id LIMIT {}",
        Transaction::columns("t"),
        Category::columns("c"),
        Bank::columns("b"),
        filters.limit
    );
    const NAME: usize = Transaction::WIDTH;
    let rows = all(conn, &sql, params_from_iter(&w.values), |r| {
        let bank = Bank::read_joined(r, NAME + 2 + Category::WIDTH)?;
        Ok(TransactionRow {
            tx: Transaction::read(r, 0)?,
            account_name: r.get(NAME)?,
            account_type: get(r, NAME + 1)?,
            category: Category::read_joined(r, NAME + 2)?,
            institution: bank.map(|b| brand(&b)).map(|b| Institution {
                name: b.label,
                image_url: b.image_url,
                color: b.color,
            }),
        })
    })?;
    let (total, net_cents) = conn.query_row(
        &format!(
            "SELECT count(*), coalesce(sum(CASE WHEN t.is_excluded THEN 0 ELSE t.amount_cents END), 0)
             FROM transactions t WHERE {condition}"
        ),
        params_from_iter(&w.values),
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok(TransactionPage { rows, total, net_cents })
}

pub fn count_needs_review(conn: &Connection, ids: AccountIds<'_>) -> Result<i64> {
    let w = conditions(&Filters { account_ids: ids, needs_review: Some(true), ..Filters::default() })?;
    let sql = format!("SELECT count(*) FROM transactions t WHERE {}", w.sql());
    Ok(conn.query_row(&sql, params_from_iter(&w.values), |r| r.get(0))?)
}

/// Transactions of visible accounts between two dates, joined with what the reports need.
pub fn for_reports(conn: &Connection, from: &str, to: &str, ids: AccountIds<'_>) -> Result<Vec<ReportTx>> {
    let mut w = Where::default();
    w.add("t.date BETWEEN ? AND ?", [from.to_owned(), to.to_owned()]);
    w.accounts(ids);
    let sql = format!(
        r#"SELECT t.id, t.account_id, t.date, t.description, t.merchant_name, t.amount_cents, t.total_installments,
                  t.category_id, c.kind, c."group", t.is_excluded
           FROM transactions t
           JOIN accounts a ON a.id = t.account_id
           LEFT JOIN categories c ON c.id = t.category_id
           WHERE a.is_hidden = 0 AND {}"#,
        w.sql()
    );
    all(conn, &sql, params_from_iter(&w.values), |r| {
        Ok(ReportTx {
            id: r.get(0)?,
            account_id: r.get(1)?,
            date: r.get(2)?,
            description: r.get(3)?,
            merchant_name: r.get(4)?,
            amount_cents: r.get(5)?,
            total_installments: r.get(6)?,
            category_id: r.get(7)?,
            category_kind: get(r, 8)?,
            category_group: get(r, 9)?,
            is_excluded: r.get(10)?,
        })
    })
}

/// The user's own choice: from here on, neither sync nor rules change it.
pub fn set_category(conn: &Connection, ids: &[String], category: &str) -> Result<usize> {
    must_exist(conn, category)?;
    let mut update = conn.prepare_cached(
        "UPDATE transactions SET category_id = ?2, category_source = 'user', needs_review = 0, updated_at = ?3
         WHERE id = ?1",
    )?;
    let now = now_iso();
    let mut changed = 0;
    for id in ids {
        changed += update.execute(params![id, category, now])?;
    }
    Ok(changed)
}

pub fn set_description(conn: &Connection, id: &str, description: &str) -> Result<()> {
    let description = validate::required(description, 200, "a descrição")?;
    found(touch(conn, "transactions", id, "description = ?2", &[&description])?, MISSING)
}

pub fn set_notes(conn: &Connection, id: &str, notes: &str) -> Result<()> {
    let notes = validate::optional(Some(notes), 1000, "a nota")?;
    found(touch(conn, "transactions", id, "notes = ?2", &[&notes])?, MISSING)
}

pub fn set_excluded(conn: &Connection, id: &str, excluded: bool) -> Result<()> {
    found(touch(conn, "transactions", id, "is_excluded = ?2, excluded_by_user = 1", &[&excluded])?, MISSING)
}

const MISSING: &str = "Transação não encontrada.";

pub fn mark_reviewed(conn: &Connection, ids: &[String]) -> Result<usize> {
    let mut changed = 0;
    for id in ids {
        changed += touch(conn, "transactions", id, "needs_review = ?2", &[&false])?;
    }
    Ok(changed)
}

pub struct NewTransaction<'a> {
    pub account_id: &'a str,
    pub date: &'a str,
    pub description: &'a str,
    pub amount_cents: Cents,
    pub category_id: Option<&'a str>,
}

pub fn create_manual(conn: &Connection, input: &NewTransaction<'_>) -> Result<String> {
    if input.amount_cents == 0 || input.amount_cents.abs() > MAX_CENTS {
        return invalid("Informe um valor diferente de zero.");
    }
    if get_account(conn, input.account_id)?.is_none_or(|a| a.source != Source::Manual) {
        return invalid("Lançamentos manuais só entram em contas manuais.");
    }
    if let Some(category) = input.category_id {
        must_exist(conn, category)?;
    }
    let id = new_id();
    conn.execute(
        "INSERT INTO transactions (id, account_id, date, description, amount_cents, category_id, category_source,
                                   needs_review)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'user', 0)",
        params![
            id,
            input.account_id,
            validate::date(input.date)?,
            validate::required(input.description, 200, "a descrição")?,
            input.amount_cents,
            input.category_id
        ],
    )?;
    Ok(id)
}

pub fn delete_manual(conn: &Connection, id: &str) -> Result<()> {
    let deleted = conn.execute(
        "DELETE FROM transactions WHERE id = ?1
         AND account_id IN (SELECT id FROM accounts WHERE source = 'manual')",
        [id],
    )?;
    found(deleted, "Só é possível excluir transações de contas manuais; use “Ocultar” para as do banco.")
}
