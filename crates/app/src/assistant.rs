//! "Diga o que recategorizar": interpret, preview, confirm, apply. The model only turns the
//! sentence into a filter; matching, preview and changes happen here.

use crate::categories::{self, must_exist};
use crate::categorize::target as rule_target;
use crate::error::{Error, Result, invalid};
use crate::models::{Category, CategorySource, Transaction, all};
use crate::rules::{self, NewRule};
use crate::transactions::set_category;
use finance_core::categorization_command::{Command, ModelCommand, Target, command_from_model};
use finance_core::money::Cents;
use rusqlite::Connection;
use serde::Serialize;

const SAMPLE: usize = 8;

pub fn check_instruction(text: &str) -> Result<&str> {
    let text = text.trim();
    match text.chars().count() {
        0..5 => invalid("Escreva o que quer recategorizar, ex.: “todas as saídas de R$ 2.600 são financiamento”."),
        5..=400 => Ok(text),
        _ => invalid("Instrução longa demais — divida em pedidos menores."),
    }
}

/// Everything the model may know about the user's data: the categories.
pub fn catalog(conn: &Connection) -> Result<String> {
    let line = |c: &Category| format!("{} | {} | group={} | kind={}", c.id, c.name, c.group, c.kind);
    Ok(categories::list(conn)?.iter().map(line).collect::<Vec<_>>().join("\n"))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub id: String,
    pub date: String,
    pub description: String,
    pub amount_cents: Cents,
    pub category_name: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub total: usize,
    pub volume_cents: Cents,
    /// Chosen by hand before; they change too, because the new instruction is more recent.
    pub manually_categorized: usize,
    pub sample: Vec<Sample>,
    pub target_name: String,
    pub target_is_new: bool,
}

#[derive(Debug, Serialize)]
pub struct Plan {
    pub command: Command,
    pub preview: Preview,
}

/// Transactions the command would change, newest first, with their current category's name.
fn affected(conn: &Connection, command: &Command, target: Option<&str>) -> Result<Vec<(Transaction, Option<String>)>> {
    let sql = format!(
        "SELECT {}, c.name FROM transactions t LEFT JOIN categories c ON c.id = t.category_id ORDER BY t.date DESC, t.id",
        Transaction::columns("t")
    );
    let mut rows = all(conn, &sql, [], |r| Ok((Transaction::read(r, 0)?, r.get(Transaction::WIDTH)?)))?;
    rows.retain(|(tx, _)| {
        let category = tx.category_id.as_deref();
        command.filter.matches(&rule_target(tx), category) && (target.is_none() || category != target)
    });
    Ok(rows)
}

/// Turns the model's answer into a plan the user can check.
pub fn plan(conn: &Connection, answer: &ModelCommand) -> Result<Plan> {
    let known = categories::list(conn)?.into_iter().map(|c| c.id).collect();
    let command = command_from_model(answer, &known).map_err(Error::Invalid)?;
    let (target_name, target_id) = match &command.target {
        Target::Existing { category_id } => (must_exist(conn, category_id)?.name, Some(category_id.as_str())),
        Target::New { new_category } => (new_category.name.clone(), None),
    };
    let rows = affected(conn, &command, target_id)?;
    let preview = Preview {
        total: rows.len(),
        volume_cents: rows.iter().map(|(tx, _)| tx.amount_cents.abs()).sum(),
        manually_categorized: rows.iter().filter(|(tx, _)| tx.category_source == CategorySource::User).count(),
        target_is_new: target_id.is_none(),
        target_name,
        sample: rows
            .into_iter()
            .take(SAMPLE)
            .map(|(tx, category_name)| Sample {
                id: tx.id,
                date: tx.date,
                description: tx.description,
                amount_cents: tx.amount_cents,
                category_name,
            })
            .collect(),
    };
    Ok(Plan { command, preview })
}

pub struct Applied {
    pub changed: usize,
    pub category_name: String,
    pub rule_created: bool,
}

/// Applies a confirmed command. Matches become the user's choice; a rule covers future ones.
pub fn apply(conn: &Connection, command: &Command) -> Result<Applied> {
    command.validate().map_err(Error::Invalid)?;
    let id = match &command.target {
        Target::Existing { category_id } => category_id.clone(),
        Target::New { new_category } => categories::create(conn, &new_category.name, new_category.group, None)?.id,
    };
    let category = must_exist(conn, &id)?;
    let ids: Vec<String> = affected(conn, command, Some(&id))?.into_iter().map(|(tx, _)| tx.id).collect();
    let changed = set_category(conn, &ids, &id)?;
    let rule_created = command.apply_to_future && command.filter.can_become_rule();
    if rule_created {
        let filter = &command.filter;
        let rule = NewRule {
            name: filter.rule_name(&category.name),
            // The latest explicit request, usually more specific than the rules already there.
            priority: 50,
            pattern: filter.text.clone().unwrap_or_default(),
            match_type: filter.match_type,
            direction: filter.direction,
            min_amount_cents: filter.min_amount_cents,
            max_amount_cents: filter.max_amount_cents,
            set_category_id: Some(id),
            ..NewRule::default()
        };
        rules::create(conn, rule, false)?;
    }
    Ok(Applied { changed, category_name: category.name, rule_created })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::create_manual;
    use crate::db::Db;
    use crate::models::{AccountType, Trigger, first};
    use crate::pluggy::tests::{FakeBank, account, item, tx};
    use crate::sync::sync;
    use crate::transactions::{NewTransaction, create_manual as add_transaction};
    use finance_core::categories::Group;
    use serde_json::{Value, json};

    fn answer(changes: Value) -> ModelCommand {
        let mut base = json!({
            "understood": true, "reason": null, "summary": "Saídas de R$ 2.600,00 → Empréstimos e financiamentos",
            "text": null, "matchType": "contains", "direction": "out", "minAmount": 2600, "maxAmount": 2600,
            "currentCategoryId": null, "targetCategoryId": "dividas", "newCategoryName": null, "newCategoryGroup": null,
            "applyToFuture": true
        });
        base.as_object_mut().unwrap().extend(changes.as_object().unwrap().clone());
        serde_json::from_value(base).unwrap()
    }

    fn pix(id: &str, date: &str, amount: f64) -> Value {
        json!({ "id": id, "date": format!("{date}T12:00:00Z"), "description": "Pix enviado|Banco Fin", "amount": amount, "categoryId": "05000000" })
    }

    fn pull(db: &Db, transactions: Vec<Value>) {
        let bank = FakeBank {
            items: vec![item(json!({}))],
            accounts: vec![account(json!({}))],
            transactions: transactions.into_iter().map(tx).collect(),
            ..FakeBank::default()
        };
        sync(db, &bank, Trigger::Manual, None).unwrap();
    }

    fn setup() -> Db {
        let db = Db::in_memory().unwrap();
        pull(
            &db,
            vec![
                pix("fin-1", "2026-04-10", -2600.0),
                pix("fin-2", "2026-05-10", -2600.0),
                pix("other", "2026-05-11", -2599.99),
                json!({ "id": "income", "type": "CREDIT", "description": "Recebido", "amount": 2600, "categoryId": "01040000" }),
            ],
        );
        db
    }

    fn category(db: &Db, id: &str) -> (String, String) {
        let sql = "SELECT category_id, category_source FROM transactions WHERE id = ?1";
        db.read(|c| first(c, sql, [id], |r| Ok((r.get(0)?, r.get(1)?)))).unwrap().unwrap()
    }

    #[test]
    fn previews_only_what_was_asked() {
        let db = setup();
        let preview = db.read(|c| plan(c, &answer(json!({})))).unwrap().preview;
        assert_eq!((preview.total, preview.volume_cents, preview.target_is_new), (2, 5_200_00, false));
        assert_eq!(preview.target_name, "Empréstimos e financiamentos");
        assert_eq!(preview.sample.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["fin-2", "fin-1"]);
    }

    #[test]
    fn the_model_is_only_told_the_categories() {
        let sent = setup().read(catalog).unwrap();
        assert!(sent.contains("dividas | Empréstimos e financiamentos"));
        assert!(!sent.contains("Banco Fin") && !sent.contains("Conta Corrente"));
    }

    #[test]
    fn applies_and_teaches_a_rule_for_the_next_sync() {
        let db = setup();
        db.write(|t| set_category(t, &["fin-1".into()], "lazer")).unwrap();
        let plan = db.read(|c| plan(c, &answer(json!({})))).unwrap();
        assert_eq!(plan.preview.manually_categorized, 1);
        // The command goes to the window and comes back as JSON.
        let command: Command = serde_json::from_value(serde_json::to_value(&plan.command).unwrap()).unwrap();
        let applied = db.write(|t| apply(t, &command)).unwrap();
        assert_eq!((applied.changed, applied.rule_created), (2, true));
        assert_eq!(category(&db, "fin-1"), ("dividas".into(), "user".into()));
        assert_eq!(category(&db, "other").0, "pix-terceiros");
        assert_ne!(category(&db, "income").0, "dividas");

        pull(&db, vec![pix("fin-3", "2026-06-10", -2600.0)]);
        assert_eq!(category(&db, "fin-3"), ("dividas".into(), "rule".into()));
    }

    #[test]
    fn a_new_request_wins_over_the_rules_already_there() {
        let db = setup();
        // Many, because equal priorities are decided by the random id.
        for _ in 0..20 {
            let broad = NewRule {
                name: "pix".into(),
                pattern: "pix".into(),
                set_category_id: Some("lazer".into()),
                ..NewRule::default()
            };
            db.write(|t| rules::create(t, broad, false)).unwrap();
        }
        let plan = db.read(|c| plan(c, &answer(json!({})))).unwrap();
        db.write(|t| apply(t, &plan.command)).unwrap();
        pull(&db, vec![pix("fin-3", "2026-06-10", -2600.0)]);
        assert_eq!(category(&db, "fin-3").0, "dividas");
    }

    #[test]
    fn creates_the_category_named_in_the_instruction() {
        let db = setup();
        db.write(|t| {
            let wallet = create_manual(t, "Carteira", AccountType::Cash, 0)?;
            let judo = NewTransaction {
                account_id: &wallet,
                date: "2026-05-20",
                description: "Mensalidade judô",
                amount_cents: -180_00,
                category_id: Some("outros"),
            };
            add_transaction(t, &judo)
        })
        .unwrap();
        let answer = answer(json!({ "text": "judô", "minAmount": null, "maxAmount": null, "targetCategoryId": null,
                                    "newCategoryName": "Esportes", "newCategoryGroup": "estilo" }));
        let plan = db.read(|c| plan(c, &answer)).unwrap();
        assert_eq!(
            (plan.preview.total, plan.preview.target_is_new, plan.preview.target_name.as_str()),
            (1, true, "Esportes")
        );
        db.write(|t| apply(t, &plan.command)).unwrap();
        let created = db.read(|c| must_exist(c, "esportes")).unwrap();
        assert_eq!((created.group, created.is_system), (Group::Estilo, false));
    }

    #[test]
    fn refuses_unclear_requests() {
        let db = setup();
        let unclear = answer(json!({ "understood": false, "reason": "Qual valor?" }));
        assert_eq!(db.read(|c| plan(c, &unclear)).unwrap_err().to_string(), "Qual valor?");
        assert!(check_instruction(" oi ").is_err() && check_instruction(&"a".repeat(401)).is_err());

        let mut command = db.read(|c| plan(c, &answer(json!({})))).unwrap().command;
        command.filter.min_amount_cents = None;
        command.filter.max_amount_cents = None;
        assert!(db.write(|t| apply(t, &command)).err().unwrap().to_string().contains("Filtro vazio"));
    }
}
