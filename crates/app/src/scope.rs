//! Turns "what am I looking at?" into the concrete accounts a view reads. Hidden accounts are
//! never part of any scope.

use crate::accounts::{AccountRow, list};
use crate::error::Result;
use crate::models::{Account, AccountType, Connection, Source};
use finance_core::institutions::{Branding, connection_brand};
use finance_core::money::Cents;
use finance_core::scope::Scope;
use finance_core::text::compare;
use rusqlite::Connection as Sqlite;
use serde::Serialize;

pub fn brand(c: &Connection) -> Branding {
    connection_brand(
        &c.connector_name,
        c.connector_image_url.as_deref(),
        c.primary_color.as_deref(),
        c.display_name.as_deref(),
    )
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountScope {
    pub key: String,
    pub kind: &'static str,
    pub label: String,
    /// Institution name for one account, number of accounts for wider scopes.
    pub detail: String,
    pub image_url: Option<String>,
    pub color: Option<String>,
    /// `None` = every visible account.
    pub account_ids: Option<Vec<String>>,
}

fn plural(n: usize) -> String {
    format!("{n} {}", if n == 1 { "conta" } else { "contas" })
}

fn everything(visible: usize) -> AccountScope {
    AccountScope {
        key: "all".into(),
        kind: "all",
        label: "Todas as contas".into(),
        detail: if visible > 1 {
            format!("{} · visão consolidada", plural(visible))
        } else {
            "visão consolidada".into()
        },
        image_url: None,
        color: None,
        account_ids: None,
    }
}

/// Stale keys (removed connection, hidden account, garbage) fall back to the consolidated view.
pub fn resolve(conn: &Sqlite, raw: &str) -> Result<AccountScope> {
    let scope = Scope::parse(raw);
    let rows = list(conn, false)?;
    let ids = |keep: &dyn Fn(&Account) -> bool| -> Vec<String> {
        rows.iter().map(|r| &r.account).filter(|a| keep(a)).map(|a| a.id.clone()).collect()
    };
    let narrowed = match &scope {
        Scope::All => None,
        Scope::Manual => {
            let ids = ids(&|a| a.source == Source::Manual);
            (!ids.is_empty()).then(|| ("manual", "Contas manuais".to_owned(), plural(ids.len()), None, None, ids))
        }
        Scope::Connection(id) => {
            let ids = ids(&|a| a.connection_id.as_ref() == Some(id));
            let connection = rows.iter().filter_map(|r| r.connection.as_ref()).find(|c| c.id == *id);
            connection.map(brand).map(|b| {
                let count = plural(ids.len());
                let detail = b.via.map_or(count.clone(), |via| format!("{count} · via {via}"));
                ("connection", b.label, detail, b.image_url, b.color, ids)
            })
        }
        Scope::Account(id) => rows.iter().find(|r| r.account.id == *id).map(|row| {
            let b = row.connection.as_ref().map(brand);
            let (detail, image, color) =
                b.map_or(("Conta manual".to_owned(), None, None), |b| (b.label, b.image_url, b.color));
            ("account", row.account.label().to_owned(), detail, image, color, vec![id.clone()])
        }),
    };
    Ok(match narrowed {
        None => everything(rows.len()),
        Some((kind, label, detail, image_url, color, ids)) => {
            AccountScope { key: scope.key(), kind, label, detail, image_url, color, account_ids: Some(ids) }
        }
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeAccount {
    pub key: String,
    pub id: String,
    pub label: String,
    pub r#type: AccountType,
    pub number: Option<String>,
    pub balance_cents: Cents,
}

#[derive(Debug, Serialize)]
pub struct TreeInstitution {
    pub key: String,
    pub connection: Connection,
    pub brand: Branding,
    pub accounts: Vec<TreeAccount>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tree {
    pub institutions: Vec<TreeInstitution>,
    pub manual: Vec<TreeAccount>,
    pub total_accounts: usize,
}

/// Everything the scope switcher offers, grouped by institution.
pub fn tree(conn: &Sqlite) -> Result<Tree> {
    let rows = list(conn, false)?;
    let total_accounts = rows.len();
    let mut institutions: Vec<TreeInstitution> = Vec::new();
    let mut manual = Vec::new();
    for AccountRow { account, connection } in rows {
        let item = TreeAccount {
            key: Scope::Account(account.id.clone()).key(),
            label: account.label().to_owned(),
            id: account.id,
            r#type: account.r#type,
            number: account.number,
            balance_cents: account.balance_cents,
        };
        let Some(connection) = connection else {
            manual.push(item);
            continue;
        };
        match institutions.iter_mut().find(|i| i.connection.id == connection.id) {
            Some(entry) => entry.accounts.push(item),
            None => institutions.push(TreeInstitution {
                key: Scope::Connection(connection.id.clone()).key(),
                brand: brand(&connection),
                connection,
                accounts: vec![item],
            }),
        }
    }
    institutions.sort_by(|a, b| compare(&a.brand.label, &b.brand.label));
    Ok(Tree { institutions, manual, total_accounts })
}
