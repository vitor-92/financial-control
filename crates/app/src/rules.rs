use crate::accounts::found;
use crate::categories::must_exist;
use crate::categorize::reapply_rules;
use crate::db::{new_id, touch};
use crate::error::{Result, invalid};
use crate::models::{Rule, all, first};
use crate::validate;
use finance_core::money::Cents;
use finance_core::rules::{Direction, MatchType, compile_pattern, has_non_text_condition, suggest_pattern};
use rusqlite::{Connection, params};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleView {
    pub rule: Rule,
    pub category_name: Option<String>,
    pub category_color: Option<String>,
}

pub fn list(conn: &Connection) -> Result<Vec<RuleView>> {
    let sql = format!(
        "SELECT {}, c.name, c.color FROM rules r LEFT JOIN categories c ON c.id = r.set_category_id
         ORDER BY r.priority, r.created_at",
        Rule::columns("r")
    );
    all(conn, &sql, [], |r| {
        Ok(RuleView {
            rule: Rule::read(r, 0)?,
            category_name: r.get(Rule::WIDTH)?,
            category_color: r.get(Rule::WIDTH + 1)?,
        })
    })
}

#[derive(Debug, Clone)]
pub struct NewRule {
    pub name: String,
    /// The lowest number wins when several rules match.
    pub priority: i64,
    pub pattern: String,
    pub match_type: MatchType,
    pub direction: Direction,
    pub min_amount_cents: Option<Cents>,
    pub max_amount_cents: Option<Cents>,
    pub account_id: Option<String>,
    pub set_category_id: Option<String>,
    pub set_description: Option<String>,
    pub set_excluded: Option<bool>,
}

impl Default for NewRule {
    fn default() -> Self {
        Self {
            name: String::new(),
            priority: 100,
            pattern: String::new(),
            match_type: MatchType::Contains,
            direction: Direction::Any,
            min_amount_cents: None,
            max_amount_cents: None,
            account_id: None,
            set_category_id: None,
            set_description: None,
            set_excluded: None,
        }
    }
}

pub struct Created {
    pub id: String,
    /// Existing transactions changed by it.
    pub changed: usize,
}

pub fn create(conn: &Connection, input: NewRule, apply_to_existing: bool) -> Result<Created> {
    let name = validate::required(&input.name, 80, "um nome para a regra")?;
    let pattern = validate::optional(Some(&input.pattern), 200, "o texto da regra")?.unwrap_or_default();
    let description = validate::optional(input.set_description.as_deref(), 200, "a nova descrição")?;
    let (min, max) = (input.min_amount_cents, input.max_amount_cents);
    if input.set_category_id.is_none() && description.is_none() && input.set_excluded.is_none() {
        return invalid("A regra precisa ter ao menos uma ação.");
    }
    if pattern.is_empty() && !has_non_text_condition(min, max, input.account_id.as_deref()) {
        return invalid("Informe um texto ou uma faixa de valor para a regra.");
    }
    if input.match_type == MatchType::Regex && compile_pattern(&pattern).is_none() {
        return invalid("Expressão regular inválida.");
    }
    if min.zip(max).is_some_and(|(min, max)| min > max) {
        return invalid("O valor mínimo é maior que o máximo.");
    }
    if let Some(category) = &input.set_category_id {
        must_exist(conn, category)?;
    }
    let id = new_id();
    conn.execute(
        "INSERT INTO rules (id, name, pattern, match_type, direction, min_amount_cents, max_amount_cents, account_id,
                            set_category_id, set_description, set_excluded, priority)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            id,
            name,
            pattern,
            input.match_type.as_str(),
            input.direction.as_str(),
            min,
            max,
            input.account_id,
            input.set_category_id,
            description,
            input.set_excluded,
            input.priority
        ],
    )?;
    let changed = if apply_to_existing { reapply_rules(conn, Some(&id))? } else { 0 };
    Ok(Created { id, changed })
}

/// Pattern and direction of a rule learned from one transaction. Learned from an expense, it must
/// not recategorize income that happens to match.
pub fn suggest(conn: &Connection, transaction: &str) -> Result<(String, Direction)> {
    let sql =
        "SELECT coalesce(description_raw, description), merchant_name, amount_cents FROM transactions WHERE id = ?1";
    let found: Option<(String, Option<String>, Cents)> =
        first(conn, sql, [transaction], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    let Some((description, merchant, cents)) = found else { return invalid("Transação não encontrada.") };
    let direction = if cents < 0 { Direction::Out } else { Direction::In };
    Ok((suggest_pattern(&description, merchant.as_deref()), direction))
}

pub fn set_enabled(conn: &Connection, id: &str, enabled: bool) -> Result<()> {
    found(touch(conn, "rules", id, "enabled = ?2", &[&enabled])?, "Regra não encontrada.")
}

pub fn delete(conn: &Connection, id: &str) -> Result<()> {
    found(conn.execute("DELETE FROM rules WHERE id = ?1", [id])?, "Regra não encontrada.")
}
