use crate::clock::now_iso;
use crate::error::Result;
use crate::models::first;
use finance_core::money::Cents;
use finance_core::planner::{DEFAULT_SPLIT, SplitTarget};
use rusqlite::{Connection, params};
use serde::Serialize;
use serde::de::DeserializeOwned;

/// Monthly net income informed by the user; 0 = infer from history.
pub const EXPECTED_INCOME: &str = "expectedMonthlyIncomeCents";
const SPLIT: &str = "splitTarget";
/// Days fetched again on every sync, to catch pending entries that were posted.
const OVERLAP: &str = "syncOverlapDays";
/// How far back the first sync of an account goes.
const INITIAL_MONTHS: &str = "initialSyncMonths";

/// Items disconnected here that Pluggy may still list.
const REMOVED: &str = "removedConnections";

/// A missing or unreadable value is the same as "not set".
pub fn get<T: DeserializeOwned>(conn: &Connection, key: &str) -> Result<Option<T>> {
    let text = first(conn, "SELECT value FROM settings WHERE key = ?1", [key], |r| r.get::<_, String>(0))?;
    Ok(text.and_then(|t| serde_json::from_str(&t).ok()))
}

pub fn set(conn: &Connection, key: &str, value: &impl Serialize) -> Result<()> {
    let text = serde_json::to_string(value).expect("settings are plain data");
    conn.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, text, now_iso()],
    )?;
    Ok(())
}

pub fn expected_income(conn: &Connection) -> Result<Cents> {
    Ok(get::<Cents>(conn, EXPECTED_INCOME)?.filter(|v| *v > 0).unwrap_or(0))
}

pub fn split_target(conn: &Connection) -> Result<SplitTarget> {
    Ok(get(conn, SPLIT)?.unwrap_or(DEFAULT_SPLIT))
}

pub fn removed_connections(conn: &Connection) -> Result<Vec<String>> {
    Ok(get(conn, REMOVED)?.unwrap_or_default())
}

pub fn add_removed_connection(conn: &Connection, id: &str) -> Result<()> {
    let mut ids = removed_connections(conn)?;
    ids.push(id.to_owned());
    set(conn, REMOVED, &ids)
}

pub fn overlap_days(conn: &Connection) -> Result<i64> {
    Ok(get::<i64>(conn, OVERLAP)?.filter(|d| (0..=60).contains(d)).unwrap_or(10))
}

pub fn initial_months(conn: &Connection) -> Result<i32> {
    Ok(get::<i32>(conn, INITIAL_MONTHS)?.filter(|m| (1..=24).contains(m)).unwrap_or(12))
}
