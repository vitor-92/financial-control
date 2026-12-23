//! Incremental, idempotent pull of the bank data.
//!
//! Each account fetches again a few days (overlap) to catch pending entries that were posted;
//! pending ones that vanish inside the window were re-issued with another id and are removed.
//! What the user decided (category, notes, name, hidden, reviewed) is never overwritten.

use crate::accounts::connections;
use crate::categorize::{categorize, load_rules, target};
use crate::clock::{now_iso, today};
use crate::db::{Db, new_id, touch};
use crate::error::Result;
use crate::models::{SyncStatus, Transaction, Trigger, all, first};
use crate::pluggy::{BankAccount, BankData, BankTransaction, Item};
use crate::settings;
use crate::statement::insert;
use finance_core::connectors::hex_color;
use finance_core::dates::{add_days, add_months, month_of};
use finance_core::institutions::{institution_from_account_names, is_aggregator};
use finance_core::rules::{RuleSet, RuleSpec};
use finance_core::text::truncate;
use rusqlite::{Connection, params};
use serde::Serialize;
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub status: SyncStatus,
    pub connections_synced: i64,
    pub accounts_synced: i64,
    pub transactions_created: i64,
    pub transactions_updated: i64,
    pub transactions_removed: i64,
    /// Account names and counts only.
    pub log: Vec<String>,
}

/// Statuses whose data may be stale until the user reconnects.
pub const BROKEN: [&str; 4] = ["LOGIN_ERROR", "OUTDATED", "WAITING_USER_INPUT", "WAITING_USER_ACTION"];

/// Syncs the given items, or all of them. The database is only locked while writing, never while
/// waiting for the network.
pub fn sync(db: &Db, bank: &dyn BankData, trigger: Trigger, only: Option<&[String]>) -> Result<SyncReport> {
    let run = new_id();
    db.write(|t| {
        t.execute(
            "INSERT INTO sync_runs (id, started_at, status, \"trigger\") VALUES (?1, ?2, 'running', ?3)",
            params![run, now_iso(), trigger.as_str()],
        )?;
        Ok(())
    })?;
    let mut report = SyncReport {
        status: SyncStatus::Success,
        connections_synced: 0,
        accounts_synced: 0,
        transactions_created: 0,
        transactions_updated: 0,
        transactions_removed: 0,
        log: Vec::new(),
    };
    if let Err(e) = sync_items(db, bank, only, &mut report) {
        report.status = SyncStatus::Error;
        report.log.push(format!("✖ {e}"));
    }
    db.write(|t| {
        t.execute(
            "UPDATE sync_runs SET finished_at = ?2, status = ?3, connections_synced = ?4, accounts_synced = ?5,
             transactions_created = ?6, transactions_updated = ?7, transactions_removed = ?8, log = ?9 WHERE id = ?1",
            params![
                run,
                now_iso(),
                report.status.as_str(),
                report.connections_synced,
                report.accounts_synced,
                report.transactions_created,
                report.transactions_updated,
                report.transactions_removed,
                report.log.join("\n")
            ],
        )?;
        Ok(())
    })?;
    Ok(report)
}

fn sync_items(db: &Db, bank: &dyn BankData, only: Option<&[String]>, report: &mut SyncReport) -> Result<()> {
    let mut listed = Vec::new();
    let mut ids: Vec<String> = match only {
        Some(ids) => ids.to_vec(),
        None => {
            // Listing recovers connections of a fresh profile, but MeuPluggy accounts and gateways
            // cannot list; the ones already known here always count.
            let known: Vec<String> = db.read(connections)?.into_iter().map(|c| c.id).collect();
            match bank.items() {
                Ok(items) => listed = items,
                Err(e) if known.is_empty() => return Err(e),
                Err(_) => report.log.push(format!("ℹ Sincronizando as {} conexões já conhecidas.", known.len())),
            }
            // Disconnected here while Pluggy could not be told: still listed there, but unwanted.
            let removed = db.read(settings::removed_connections)?;
            let listed = listed.iter().map(|i| i.id.clone()).filter(|id| !removed.contains(id));
            listed.chain(known).collect()
        }
    };
    let mut seen = HashSet::new();
    ids.retain(|id| seen.insert(id.clone()));
    if ids.is_empty() {
        report.log.push("Nenhuma conexão encontrada. Conecte um banco na tela Contas.".into());
    }
    for id in ids {
        let item = listed.iter().find(|i| i.id == id).cloned().map_or_else(|| bank.item(&id), Ok);
        let (name, result) = match item {
            Ok(item) => (item.connector.name.clone(), sync_item(db, bank, &item, report)),
            Err(e) => (format!("Conexão {}…", truncate(&id, 8)), Err(e)),
        };
        if let Err(e) = result {
            report.status = SyncStatus::Partial;
            report.log.push(format!("✖ {name}: {e}"));
        }
    }
    Ok(())
}

fn sync_item(db: &Db, bank: &dyn BankData, item: &Item, report: &mut SyncReport) -> Result<()> {
    db.write(|t| save_connection(t, item))?;
    report.connections_synced += 1;
    if BROKEN.contains(&item.status.as_str()) {
        report.status = SyncStatus::Partial;
        report.log.push(format!(
            "⚠ {}: status {} — reconecte pela tela Contas. Dados existentes mantidos.",
            item.connector.name, item.status
        ));
    }
    let specs = db.read(load_rules)?;
    for account in bank.accounts(&item.id)? {
        let from = db.write(|t| {
            save_account(t, &account)?;
            window_start(t, &account.id)
        })?;
        report.accounts_synced += 1;
        let remote = bank.transactions(&account.id, &from)?;
        report.log.push(format!("✔ {}: {} transações desde {from}", account.display_name(), remote.len()));
        let changes = db.write(|t| save_transactions(t, &account.id, remote, &from, &specs))?;
        report.transactions_created += changes.created;
        report.transactions_updated += changes.updated;
        report.transactions_removed += changes.removed;
    }
    db.write(|t| name_after_bank(t, item))
}

fn save_connection(conn: &Connection, item: &Item) -> Result<()> {
    let c = &item.connector;
    conn.execute(
        "INSERT INTO connections (id, connector_id, connector_name, connector_image_url, primary_color, is_sandbox,
                                  status, execution_status, error_message, last_updated_at, consent_expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT (id) DO UPDATE SET connector_id = excluded.connector_id, connector_name = excluded.connector_name,
           connector_image_url = excluded.connector_image_url, primary_color = excluded.primary_color,
           is_sandbox = excluded.is_sandbox, status = excluded.status, execution_status = excluded.execution_status,
           error_message = excluded.error_message, last_updated_at = excluded.last_updated_at,
           consent_expires_at = excluded.consent_expires_at, updated_at = ?12",
        params![
            item.id,
            c.id,
            c.name,
            c.image_url,
            hex_color(c.primary_color.as_deref()),
            c.is_sandbox == Some(true),
            item.status,
            item.execution_status,
            item.error.as_ref().and_then(|e| e.message.as_deref()),
            item.last_updated_at,
            item.consent_expires_at,
            now_iso()
        ],
    )?;
    Ok(())
}

/// Only what belongs to the bank is refreshed; name, nickname and visibility are the user's.
fn save_account(conn: &Connection, a: &BankAccount) -> Result<()> {
    let filled = |t: &Option<String>| t.clone().filter(|t| !t.is_empty());
    conn.execute(
        "INSERT INTO accounts (id, connection_id, source, type, subtype, name, number, currency, balance_cents,
                               credit_limit_cents)
         VALUES (?1, ?2, 'pluggy', ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (id) DO UPDATE SET balance_cents = excluded.balance_cents,
           credit_limit_cents = excluded.credit_limit_cents, subtype = excluded.subtype, number = excluded.number,
           updated_at = ?10",
        params![
            a.id,
            a.item_id,
            a.r#type.as_str(),
            a.subtype,
            a.display_name(),
            filled(&a.number),
            filled(&a.currency_code).unwrap_or_else(|| "BRL".into()),
            a.balance_cents()?,
            a.credit_limit_cents()?,
            now_iso()
        ],
    )?;
    Ok(())
}

fn window_start(conn: &Connection, account: &str) -> Result<String> {
    let last: Option<String> =
        conn.query_row("SELECT max(date) FROM transactions WHERE account_id = ?1", [account], |r| r.get(0))?;
    Ok(match last {
        // A future installment must not push the window past today.
        Some(last) => add_days(last.as_str().min(&today()), -settings::overlap_days(conn)?),
        None => format!("{}-01", add_months(month_of(&today()), -settings::initial_months(conn)?)),
    })
}

#[derive(Default)]
struct Changes {
    created: i64,
    updated: i64,
    removed: i64,
}

fn save_transactions(
    conn: &Connection,
    account: &str,
    remote: Vec<BankTransaction>,
    window: &str,
    specs: &[RuleSpec],
) -> Result<Changes> {
    let rules = RuleSet::new(specs);
    let now = now_iso();
    let mut changes = Changes::default();
    let mut current_ids = HashSet::new();
    let find = format!("SELECT {} FROM transactions t WHERE t.id = ?1", Transaction::columns("t"));
    for raw in remote {
        let mut new = raw.map(&now)?;
        // Never trust the provider to stay inside the account that was asked for.
        account.clone_into(&mut new.account_id);
        current_ids.insert(new.id.clone());
        let Some(old) = first(conn, &find, [&new.id], |r| Transaction::read(r, 0))? else {
            let auto = categorize(&target(&new), new.pluggy_category_id.as_deref(), &rules);
            new.category_id = Some(auto.category_id);
            new.category_source = auto.source;
            new.is_excluded = auto.is_excluded;
            new.needs_review = auto.needs_review;
            new.description = auto.description.unwrap_or(new.description);
            insert(conn, &new)?;
            changes.created += 1;
            continue;
        };
        // The provider's fields come from it; everything else, description included, stays.
        let merged = Transaction {
            account_id: old.account_id.clone(),
            description: old.description.clone(),
            currency: old.currency.clone(),
            category_id: old.category_id.clone(),
            category_source: old.category_source,
            is_excluded: old.is_excluded,
            excluded_by_user: old.excluded_by_user,
            needs_review: old.needs_review,
            notes: old.notes.clone(),
            import_format: old.import_format,
            import_reference: old.import_reference.clone(),
            created_at: old.created_at.clone(),
            updated_at: old.updated_at.clone(),
            ..new
        };
        if merged != old {
            touch(
                conn,
                "transactions",
                &merged.id,
                "date = ?2, amount_cents = ?3, status = ?4, description_raw = ?5, merchant_name = ?6,
                 pluggy_category_id = ?7, pluggy_category = ?8, installment_number = ?9, total_installments = ?10",
                &[
                    &merged.date,
                    &merged.amount_cents,
                    &merged.status.as_str(),
                    &merged.description_raw,
                    &merged.merchant_name,
                    &merged.pluggy_category_id,
                    &merged.pluggy_category,
                    &merged.installment_number,
                    &merged.total_installments,
                ],
            )?;
            changes.updated += 1;
        }
    }
    let pending: Vec<String> = all(
        conn,
        "SELECT id FROM transactions WHERE account_id = ?1 AND status = 'PENDING' AND date >= ?2",
        [account, window],
        |r| r.get(0),
    )?;
    for id in pending.iter().filter(|id| !current_ids.contains(*id)) {
        changes.removed += conn.execute("DELETE FROM transactions WHERE id = ?1", [id])? as i64;
    }
    Ok(changes)
}

/// Every MeuPluggy item is called "MeuPluggy"; name it after the bank found in its accounts,
/// unless the user already named it.
fn name_after_bank(conn: &Connection, item: &Item) -> Result<()> {
    if !is_aggregator(&item.connector.name) {
        return Ok(());
    }
    let names = all(conn, "SELECT name FROM accounts WHERE connection_id = ?1", [&item.id], |r| r.get(0))?;
    if let Some(bank) = institution_from_account_names(&names) {
        conn.execute(
            "UPDATE connections SET display_name = ?2 WHERE id = ?1 AND display_name IS NULL",
            [&item.id, &bank.name],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts;
    use crate::pluggy::tests::{FakeBank, account, item, tx};
    use crate::rules::{NewRule, create as create_rule};
    use crate::transactions::{set_category, set_notes};
    use serde_json::json;

    fn run(db: &Db, bank: &FakeBank) -> SyncReport {
        sync(db, bank, Trigger::Manual, None).unwrap()
    }

    fn get(db: &Db, id: &str) -> Option<Transaction> {
        let sql = format!("SELECT {} FROM transactions t WHERE t.id = ?1", Transaction::columns("t"));
        db.read(|c| first(c, &sql, [id], |r| Transaction::read(r, 0))).unwrap()
    }

    fn one_account(transactions: Vec<BankTransaction>) -> FakeBank {
        FakeBank {
            items: vec![item(json!({}))],
            accounts: vec![account(json!({}))],
            transactions,
            ..FakeBank::default()
        }
    }

    #[test]
    fn a_disconnected_bank_does_not_come_back() {
        let db = Db::in_memory().unwrap();
        let bank = one_account(vec![tx(json!({}))]);
        run(&db, &bank);
        db.write(|t| accounts::remove_connection(t, "item-1", false)).unwrap();
        assert_eq!(run(&db, &bank).connections_synced, 0);
        assert!(get(&db, "tx-1").is_none());
        // Asked for by name (connecting again) it does.
        sync(&db, &bank, Trigger::Connect, Some(&["item-1".into()])).unwrap();
        assert_eq!(run(&db, &bank).connections_synced, 1);
        assert!(get(&db, "tx-1").is_some());
    }

    #[test]
    fn imports_categorized_transactions() {
        let db = Db::in_memory().unwrap();
        let r = run(
            &db,
            &one_account(vec![
                tx(json!({})),
                tx(
                    json!({ "id": "tx-2", "description": "TED SALARIO", "type": "CREDIT", "amount": 8000, "categoryId": "01010000" }),
                ),
                tx(json!({ "id": "tx-3", "description": "PIX JOAO", "amount": -50, "categoryId": "05070000" })),
            ]),
        );
        assert_eq!(
            (r.status, r.connections_synced, r.accounts_synced, r.transactions_created),
            (SyncStatus::Success, 1, 1, 3)
        );
        assert_eq!(db.read(|c| accounts::get(c, "acc-1")).unwrap().unwrap().balance_cents, 1_520_35);
        let category =
            |id| get(&db, id).map(|t| (t.category_id.unwrap(), t.category_source.as_str(), t.needs_review)).unwrap();
        assert_eq!(category("tx-1"), ("restaurantes".into(), "pluggy", false));
        assert_eq!(category("tx-2"), ("salario".into(), "pluggy", false));
        assert_eq!(category("tx-3"), ("pix-terceiros".into(), "pluggy", true));
        let runs = db.read(|c| accounts::recent_sync_runs(c, 5)).unwrap();
        assert_eq!((runs.len(), runs[0].status, runs[0].transactions_created), (1, SyncStatus::Success, 3));
    }

    #[test]
    fn repeating_changes_nothing_and_the_users_choices_survive() {
        let db = Db::in_memory().unwrap();
        run(&db, &one_account(vec![tx(json!({}))]));
        db.write(|t| {
            set_category(t, &["tx-1".into()], "lazer")?;
            set_notes(t, "tx-1", "aniversário")
        })
        .unwrap();
        let same = run(&db, &one_account(vec![tx(json!({}))]));
        assert_eq!((same.transactions_created, same.transactions_updated), (0, 0));

        let corrected = run(&db, &one_account(vec![tx(json!({ "amount": -47.9 }))]));
        assert_eq!((corrected.transactions_created, corrected.transactions_updated), (0, 1));
        let t = get(&db, "tx-1").unwrap();
        assert_eq!(
            (t.amount_cents, t.category_id.as_deref(), t.notes.as_deref()),
            (-47_90, Some("lazer"), Some("aniversário"))
        );
    }

    #[test]
    fn pending_entries_reissued_as_posted_are_removed() {
        let db = Db::in_memory().unwrap();
        run(&db, &one_account(vec![tx(json!({ "id": "pending-1", "status": "PENDING" }))]));
        let r = run(&db, &one_account(vec![tx(json!({ "id": "posted-1" }))]));
        assert_eq!(r.transactions_removed, 1);
        assert!(get(&db, "pending-1").is_none() && get(&db, "posted-1").is_some());
    }

    #[test]
    fn a_future_installment_does_not_hide_new_transactions() {
        let db = Db::in_memory().unwrap();
        let recent = add_days(&today(), -1);
        run(&db, &one_account(vec![tx(json!({ "id": "parcela", "date": add_days(&today(), 90) }))]));
        run(&db, &one_account(vec![tx(json!({ "id": "nova", "date": recent }))]));
        assert!(get(&db, "nova").is_some());
    }

    #[test]
    fn rules_come_before_pluggys_category() {
        let db = Db::in_memory().unwrap();
        let rule = NewRule {
            name: "iFood é lazer".into(),
            pattern: "ifood".into(),
            set_category_id: Some("lazer".into()),
            set_description: Some("iFood".into()),
            ..NewRule::default()
        };
        db.write(|t| create_rule(t, rule, true)).unwrap();
        run(&db, &one_account(vec![tx(json!({}))]));
        let t = get(&db, "tx-1").unwrap();
        assert_eq!(
            (t.category_id.as_deref(), t.category_source.as_str(), t.description.as_str()),
            (Some("lazer"), "rule", "iFood")
        );
    }

    #[test]
    fn a_broken_connection_is_partial_and_does_not_stop_the_others() {
        let db = Db::in_memory().unwrap();
        let mut bank = FakeBank {
            items: vec![item(json!({ "id": "item-a" })), item(json!({ "id": "item-b" }))],
            accounts: vec![
                account(json!({ "id": "a1", "itemId": "item-a" })),
                account(json!({ "id": "b1", "itemId": "item-b" })),
            ],
            transactions: vec![
                tx(json!({ "id": "ta", "accountId": "a1" })),
                tx(json!({ "id": "tb", "accountId": "b1" })),
            ],
            ..FakeBank::default()
        };
        assert_eq!(run(&db, &bank).connections_synced, 2);
        bank.items.remove(0);
        let r = run(&db, &bank);
        assert_eq!((r.status, r.connections_synced), (SyncStatus::Partial, 1));
        assert!(r.log.join(" ").contains("404"));

        bank.items = vec![item(json!({ "id": "item-b", "status": "LOGIN_ERROR" }))];
        let r = sync(&db, &bank, Trigger::Manual, Some(&["item-b".into()])).unwrap();
        assert_eq!(r.status, SyncStatus::Partial);
        assert!(r.log.join(" ").contains("LOGIN_ERROR"));
    }

    #[test]
    fn known_connections_sync_when_listing_is_not_allowed() {
        let db = Db::in_memory().unwrap();
        let mut bank = one_account(vec![tx(json!({}))]);
        bank.cannot_list = true;
        assert_eq!(run(&db, &bank).status, SyncStatus::Error);
        sync(&db, &bank, Trigger::Connect, Some(&["item-1".into()])).unwrap();
        bank.transactions.push(tx(json!({ "id": "tx-new", "amount": -10 })));
        let r = run(&db, &bank);
        assert_eq!((r.status, r.connections_synced, r.transactions_created), (SyncStatus::Success, 1, 1));
        assert!(r.log.join(" ").contains("já conhecidas"));
    }

    #[test]
    fn aggregator_connections_are_named_after_their_bank_once() {
        let db = Db::in_memory().unwrap();
        let meu = json!({ "id": 200, "name": "MeuPluggy" });
        let bank = FakeBank {
            items: vec![
                item(json!({ "id": "meu-nu", "connector": meu })),
                item(json!({ "id": "meu-inter", "connector": meu })),
                item(json!({ "id": "direto" })),
            ],
            accounts: vec![
                account(
                    json!({ "id": "nu", "itemId": "meu-nu", "name": "Nu Pagamentos S.A. - Instituição de Pagamento" }),
                ),
                account(json!({ "id": "in", "itemId": "meu-inter", "name": "Banco Inter S.A." })),
            ],
            ..FakeBank::default()
        };
        run(&db, &bank);
        let name =
            |id: &str| db.read(accounts::connections).unwrap().into_iter().find(|c| c.id == id).unwrap().display_name;
        assert_eq!((name("meu-nu").as_deref(), name("meu-inter").as_deref()), (Some("Nubank"), Some("Inter")));
        assert_eq!(name("direto"), None);
        db.write(|t| accounts::rename_connection(t, "meu-inter", "Inter PJ")).unwrap();
        run(&db, &bank);
        assert_eq!(name("meu-inter").as_deref(), Some("Inter PJ"));
    }
}
