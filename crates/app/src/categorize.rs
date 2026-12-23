//! Category of a new transaction, highest precedence first: the user's rules, card bill payments,
//! Pluggy's category mapped to ours, and a default by direction. Anything uncertain goes to the
//! review inbox. Categories chosen by hand are never touched here.

use crate::clock::now_iso;
use crate::error::Result;
use crate::models::{CategorySource, Rule, Transaction, all};
use finance_core::categories::{CARD_BILL, MappedCategory, is_card_bill_payment, map_pluggy_category};
use finance_core::rules::{RuleSet, RuleSpec, RuleTarget};
use rusqlite::{Connection, params};
use std::collections::HashMap;

pub fn load_rules(conn: &Connection) -> Result<Vec<RuleSpec>> {
    let sql = format!("SELECT {} FROM rules r WHERE r.enabled = 1", Rule::columns("r"));
    all(conn, &sql, [], |r| Rule::read(r, 0).map(RuleSpec::from))
}

pub struct Categorization {
    pub category_id: String,
    pub source: CategorySource,
    pub description: Option<String>,
    pub is_excluded: bool,
    pub needs_review: bool,
}

pub fn categorize(tx: &RuleTarget<'_>, pluggy_category: Option<&str>, rules: &RuleSet<'_>) -> Categorization {
    let effect = rules.apply(tx).unwrap_or_default();
    let is_excluded = effect.is_excluded.unwrap_or(false);
    if let Some(category_id) = effect.category_id {
        return Categorization {
            category_id,
            source: CategorySource::Rule,
            description: effect.description,
            is_excluded,
            needs_review: false,
        };
    }
    let mapped = if is_card_bill_payment(tx.description, tx.amount_cents) {
        MappedCategory { category_id: CARD_BILL, confident: true }
    } else {
        map_pluggy_category(pluggy_category, tx.amount_cents)
    };
    Categorization {
        category_id: mapped.category_id.to_owned(),
        source: if pluggy_category.is_some() { CategorySource::Pluggy } else { CategorySource::Default },
        description: effect.description,
        is_excluded,
        needs_review: !mapped.confident,
    }
}

pub fn target(tx: &Transaction) -> RuleTarget<'_> {
    RuleTarget {
        description: &tx.description,
        description_raw: tx.description_raw.as_deref(),
        merchant_name: tx.merchant_name.as_deref(),
        amount_cents: tx.amount_cents,
        account_id: &tx.account_id,
    }
}

/// Runs the rules (or only one) over existing transactions, never over a category chosen by the
/// user. Returns how many rows changed.
pub fn reapply_rules(conn: &Connection, only: Option<&str>) -> Result<usize> {
    let mut specs = load_rules(conn)?;
    specs.retain(|r| only.is_none_or(|id| r.id == id));
    let rules = RuleSet::new(&specs);
    if rules.is_empty() {
        return Ok(0);
    }
    let sql = format!("SELECT {} FROM transactions t WHERE t.category_source <> 'user'", Transaction::columns("t"));
    let mut hits: HashMap<String, i64> = HashMap::new();
    for tx in all(conn, &sql, [], |r| Transaction::read(r, 0))? {
        let Some(effect) = rules.apply(&target(&tx)) else { continue };
        let recategorized = effect.category_id.is_some() && effect.category_id != tx.category_id;
        let description = effect.description.unwrap_or_else(|| tx.description.clone());
        let is_excluded = effect.is_excluded.filter(|_| !tx.excluded_by_user).unwrap_or(tx.is_excluded);
        if !recategorized && description == tx.description && is_excluded == tx.is_excluded {
            continue;
        }
        let (category, source, review) = if recategorized {
            (effect.category_id, CategorySource::Rule, false)
        } else {
            (tx.category_id, tx.category_source, tx.needs_review)
        };
        conn.prepare_cached(
            "UPDATE transactions SET category_id = ?2, category_source = ?3, needs_review = ?4, description = ?5,
             is_excluded = ?6, updated_at = ?7 WHERE id = ?1",
        )?
        .execute(params![tx.id, category, source.as_str(), review, description, is_excluded, now_iso()])?;
        *hits.entry(effect.rule_id).or_default() += 1;
    }
    for (rule, count) in &hits {
        conn.execute("UPDATE rules SET times_applied = times_applied + ?2 WHERE id = ?1", params![rule, count])?;
    }
    Ok(hits.values().sum::<i64>() as usize)
}
