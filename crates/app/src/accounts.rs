use crate::db::{new_id, touch};
use crate::error::{Result, invalid};
use crate::models::{Account, AccountType, Connection, SyncRun, all, first};
use crate::settings;
use crate::validate;
use finance_core::money::Cents;
use rusqlite::{Connection as Sqlite, params};
use serde::Serialize;

/// Accounts a view may read; `None` = every visible account.
pub type AccountIds<'a> = Option<&'a [String]>;

pub fn in_scope(ids: AccountIds<'_>, account_id: &str) -> bool {
    ids.is_none_or(|ids| ids.iter().any(|id| id == account_id))
}

#[derive(Debug, Clone, Serialize)]
pub struct AccountRow {
    pub account: Account,
    pub connection: Option<Connection>,
}

pub fn list(conn: &Sqlite, include_hidden: bool) -> Result<Vec<AccountRow>> {
    let sql = format!(
        "SELECT {}, {} FROM accounts a LEFT JOIN connections c ON c.id = a.connection_id
         WHERE ?1 OR a.is_hidden = 0 ORDER BY a.type, a.name",
        Account::columns("a"),
        Connection::columns("c")
    );
    all(conn, &sql, [include_hidden], |r| {
        Ok(AccountRow { account: Account::read(r, 0)?, connection: Connection::read_joined(r, Account::WIDTH)? })
    })
}

pub fn get(conn: &Sqlite, id: &str) -> Result<Option<Account>> {
    let sql = format!("SELECT {} FROM accounts a WHERE a.id = ?1", Account::columns("a"));
    first(conn, &sql, [id], |r| Account::read(r, 0))
}

pub fn connections(conn: &Sqlite) -> Result<Vec<Connection>> {
    let sql = format!("SELECT {} FROM connections c ORDER BY c.connector_name", Connection::columns("c"));
    all(conn, &sql, [], |r| Connection::read(r, 0))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetWorth {
    pub assets_cents: Cents,
    pub liabilities_cents: Cents,
    pub net_worth_cents: Cents,
}

/// Assets minus card debt. Card balances are stored as the positive amount owed.
pub fn net_worth(conn: &Sqlite, ids: AccountIds<'_>) -> Result<NetWorth> {
    let (mut assets, mut liabilities) = (0, 0);
    for AccountRow { account, .. } in list(conn, false)? {
        if !account.include_in_net_worth || !in_scope(ids, &account.id) {
            continue;
        }
        match account.r#type {
            AccountType::Credit => liabilities += account.balance_cents,
            _ => assets += account.balance_cents,
        }
    }
    Ok(NetWorth { assets_cents: assets, liabilities_cents: liabilities, net_worth_cents: assets - liabilities })
}

pub fn create_manual(conn: &Sqlite, name: &str, kind: AccountType, balance: Cents) -> Result<String> {
    let id = new_id();
    conn.execute(
        "INSERT INTO accounts (id, source, type, name, balance_cents) VALUES (?1, 'manual', ?2, ?3, ?4)",
        params![id, kind.as_str(), validate::required(name, 80, "o nome da conta")?, balance],
    )?;
    Ok(id)
}

/// Nickname; blank goes back to the bank's name.
pub fn rename(conn: &Sqlite, id: &str, name: &str) -> Result<()> {
    let name = validate::optional(Some(name), 80, "o apelido")?;
    found(touch(conn, "accounts", id, "display_name = ?2", &[&name])?, "Conta não encontrada.")
}

pub fn set_hidden(conn: &Sqlite, id: &str, hidden: bool) -> Result<()> {
    found(touch(conn, "accounts", id, "is_hidden = ?2", &[&hidden])?, "Conta não encontrada.")
}

/// Nickname of an institution; blank goes back to its own name.
pub fn rename_connection(conn: &Sqlite, id: &str, name: &str) -> Result<()> {
    let name = validate::optional(Some(name), 60, "o apelido")?;
    found(touch(conn, "connections", id, "display_name = ?2", &[&name])?, "Conexão não encontrada.")
}

/// Removes the connection with its accounts and transactions.
/// `revoked`: whether Pluggy already knows. If not, syncing must not bring it back.
pub fn remove_connection(conn: &Sqlite, id: &str, revoked: bool) -> Result<()> {
    if !revoked {
        settings::add_removed_connection(conn, id)?;
    }
    found(conn.execute("DELETE FROM connections WHERE id = ?1", [id])?, "Conexão não encontrada.")
}

pub fn recent_sync_runs(conn: &Sqlite, limit: i64) -> Result<Vec<SyncRun>> {
    let sql = format!("SELECT {} FROM sync_runs s ORDER BY s.started_at DESC LIMIT ?1", SyncRun::columns("s"));
    all(conn, &sql, [limit], |r| SyncRun::read(r, 0))
}

pub(crate) fn found(changed: usize, otherwise: &str) -> Result<()> {
    if changed == 0 { invalid(otherwise) } else { Ok(()) }
}
