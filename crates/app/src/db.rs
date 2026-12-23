//! The encrypted local database: opening, migrations and whole-database copies.

use crate::clock::now_iso;
use crate::error::{Result, invalid};
use crate::models::check_readable;
use finance_core::categories::SYSTEM_CATEGORIES;
use rusqlite::{Connection, Transaction, TransactionBehavior, params};
use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use zeroize::Zeroizing;

pub type Key = Zeroizing<[u8; 32]>;

/// Applied in order; the count of applied ones lives in `PRAGMA user_version`. Never edit one
/// that has shipped: add another.
const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/0000_init.sql"),
    include_str!("../migrations/0001_connection_display_name.sql"),
    include_str!("../migrations/0002_statement_import_identity.sql"),
    include_str!("../migrations/0003_card_bill_payments.sql"),
    include_str!("../migrations/0004_user_exclusion.sql"),
];

/// Every table with user data, parents before children.
const TABLES: &[&str] = &[
    "connections",
    "accounts",
    "categories",
    "transactions",
    "rules",
    "budgets",
    "goals",
    "goal_contributions",
    "sync_runs",
    "settings",
];

pub struct Db(Mutex<Connection>);

impl Db {
    /// Opens a profile. `before_migration` runs when an existing database is about to change
    /// schema, so the caller can take a backup first; if it fails, nothing is migrated.
    pub fn open(path: &Path, key: &Key, before_migration: impl FnOnce(&Connection) -> Result<()>) -> Result<Self> {
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        let conn = Connection::open(path)?;
        apply_key(&conn, key)?;
        conn.busy_timeout(Duration::from_secs(5))?;
        // The first read is what proves the key.
        let version = schema_version(&conn)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        if version > 0 && version < MIGRATIONS.len() {
            before_migration(&conn)?;
        }
        prepare(&conn)?;
        Ok(Self(Mutex::new(conn)))
    }

    pub fn in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        prepare(&conn)?;
        Ok(Self(Mutex::new(conn)))
    }

    fn lock(&self) -> MutexGuard<'_, Connection> {
        // A panic mid-write leaves SQLite's own transaction rolled back, so the handle is usable.
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn read<T>(&self, query: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        query(&self.lock())
    }

    /// Runs `change` atomically: an error undoes everything it did.
    pub fn write<T>(&self, change: impl FnOnce(&Transaction<'_>) -> Result<T>) -> Result<T> {
        let mut conn = self.lock();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let value = change(&tx)?;
        tx.commit()?;
        Ok(value)
    }
}

fn apply_key(conn: &Connection, key: &Key) -> Result<()> {
    let hex: Zeroizing<String> = Zeroizing::new(key.iter().map(|b| format!("{b:02x}")).collect());
    // SQLCipher 4 layout: AES-256 per page plus HMAC, readable by standard tools with the key.
    let sql = Zeroizing::new(format!("PRAGMA cipher='sqlcipher'; PRAGMA legacy=4; PRAGMA key=\"x'{}'\";", *hex));
    conn.execute_batch(&sql)?;
    Ok(())
}

fn prepare(conn: &Connection) -> Result<()> {
    conn.pragma_update(None, "foreign_keys", true)?;
    conn.pragma_update(None, "trusted_schema", false)?;
    migrate(conn, MIGRATIONS.len())?;
    seed_categories(conn)
}

/// Databases from the first (Node) version tracked migrations in a table of their own.
fn schema_version(conn: &Connection) -> Result<usize> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let has_legacy: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = '__drizzle_migrations' AND type = 'table')",
        [],
        |r| r.get(0),
    )?;
    let version = if version == 0 && has_legacy {
        conn.query_row("SELECT count(*) FROM __drizzle_migrations", [], |r| r.get(0))?
    } else {
        version
    };
    usize::try_from(version).or_else(|_| invalid("Versão do banco inválida."))
}

fn migrate(conn: &Connection, target: usize) -> Result<()> {
    let version = schema_version(conn)?;
    if version > MIGRATIONS.len() {
        return invalid("Este arquivo foi criado por uma versão mais nova do aplicativo. Atualize o Finanças.");
    }
    for (index, sql) in MIGRATIONS.iter().enumerate().take(target).skip(version) {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (index + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

/// New system categories appear on their own; the user's edits to name, color, icon and group are
/// kept. `kind` is enforced because the cash-flow math depends on it.
fn seed_categories(conn: &Connection) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    {
        let mut insert = tx.prepare(
            r#"INSERT INTO categories (id, name, kind, "group", icon, color, sort_order, is_system)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)
               ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, sort_order = excluded.sort_order"#,
        )?;
        for (order, c) in (0i64..).zip(SYSTEM_CATEGORIES) {
            let kind = c.group.kind().as_str();
            insert.execute(params![c.id, c.name, kind, c.group.as_str(), c.icon, c.color, order])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// Plaintext SQLite image of the whole database, only ever held in memory (backups encrypt it).
pub fn export_image(conn: &Connection) -> Result<Zeroizing<Vec<u8>>> {
    let mut copy = Connection::open_in_memory()?;
    // On the source's own version: this also runs right before a migration.
    migrate(&copy, schema_version(conn)?)?;
    copy_rows(conn, &copy)?;
    Ok(Zeroizing::new(copy.serialize("main")?.to_vec()))
}

/// Opens an image (from a backup or from the Node version) and brings it to the current schema.
/// Only rows of known tables are taken: no SQL stored in the file is ever executed.
pub fn open_image(mut image: Zeroizing<Vec<u8>>) -> Result<Connection> {
    if image.len() < 100 || !image.starts_with(b"SQLite format 3\0") {
        return invalid("O arquivo não é um banco do Finanças.");
    }
    // An in-memory database cannot use WAL; this switches the image to the rollback format.
    image[18] = 1;
    image[19] = 1;
    let mut source = Connection::open_in_memory()?;
    let size = image.len();
    source.deserialize_read_exact("main", image.as_slice(), size, true)?;
    source.pragma_update(None, "trusted_schema", false)?;
    let integrity: String = source.query_row("PRAGMA integrity_check(1)", [], |r| r.get(0))?;
    if integrity != "ok" {
        return invalid("O arquivo está danificado.");
    }
    let version = schema_version(&source)?;
    if version == 0 {
        return invalid("O arquivo não é um banco do Finanças.");
    }
    if version > MIGRATIONS.len() {
        return invalid("Este arquivo foi criado por uma versão mais nova do aplicativo. Atualize o Finanças.");
    }
    require_plain_tables(&source)?;
    let clean = Connection::open_in_memory()?;
    migrate(&clean, version)?;
    copy_rows(&source, &clean)?;
    prepare(&clean)?;
    check_links(&clean)?;
    check_readable(&clean)?;
    Ok(clean)
}

/// A view or a computed column under a known name would run SQL chosen by whoever made the file.
fn require_plain_tables(source: &Connection) -> Result<()> {
    for table in TABLES {
        let plain: bool = source.query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE name = ?1 AND type = 'table' AND rootpage > 0)
                AND NOT EXISTS (SELECT 1 FROM pragma_table_xinfo(?1) WHERE hidden <> 0)",
            [table],
            |r| r.get(0),
        )?;
        if !plain {
            return invalid("O arquivo não tem a estrutura esperada de um banco do Finanças.");
        }
    }
    Ok(())
}

/// Replaces everything in the open database with the contents of `source`, in one transaction.
pub fn replace_all(db: &Db, source: &Connection) -> Result<()> {
    db.write(|tx| {
        tx.pragma_update(None, "defer_foreign_keys", true)?;
        for table in TABLES.iter().rev() {
            tx.execute(&format!("DELETE FROM {table}"), [])?;
        }
        copy_rows(source, tx)?;
        check_links(tx)
    })
}

fn check_links(conn: &Connection) -> Result<()> {
    let broken = conn.prepare("PRAGMA foreign_key_check")?.exists([])?;
    if broken { invalid("O arquivo tem vínculos inválidos entre os registros.") } else { Ok(()) }
}

/// Copies every known table between two databases on the same schema version.
fn copy_rows(source: &Connection, target: &Connection) -> Result<()> {
    for table in TABLES {
        let columns: Vec<String> = target
            // Backticks: SQLite reads an unknown name in double quotes as a text, not as an error.
            .prepare(&format!("SELECT '`' || name || '`' FROM pragma_table_info('{table}')"))?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let list = columns.join(", ");
        let slots = vec!["?"; columns.len()].join(", ");
        let mut insert = target.prepare(&format!("INSERT INTO {table} ({list}) VALUES ({slots})"))?;
        let Ok(mut select) = source.prepare(&format!("SELECT {list} FROM {table}")) else {
            return invalid("O arquivo não tem a estrutura esperada de um banco do Finanças.");
        };
        let mut rows = select.query([])?;
        while let Some(row) = rows.next()? {
            for index in 0..columns.len() {
                insert.raw_bind_parameter(index + 1, row.get_ref(index)?)?;
            }
            insert.raw_execute()?;
        }
    }
    Ok(())
}

/// Number of rows per table, the only thing ever logged about the contents.
pub fn row_counts(conn: &Connection) -> Result<Vec<(&'static str, i64)>> {
    TABLES
        .iter()
        .map(|table| Ok((*table, conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))?)))
        .collect()
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Sets `updated_at` together with the given assignments ("name = ?2"); `?1` is the id.
pub(crate) fn touch(
    conn: &Connection,
    table: &str,
    id: &str,
    assignments: &str,
    values: &[&dyn rusqlite::ToSql],
) -> Result<usize> {
    let sql = format!("UPDATE {table} SET {assignments}, updated_at = '{}' WHERE id = ?1", now_iso());
    let mut all: Vec<&dyn rusqlite::ToSql> = vec![&id];
    all.extend_from_slice(values);
    Ok(conn.execute(&sql, all.as_slice())?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(byte: u8) -> Key {
        Zeroizing::new([byte; 32])
    }

    fn add_account(db: &Db, name: &str) {
        db.write(|t| {
            t.execute("INSERT INTO accounts (id, source, type, name) VALUES (?1, 'manual', 'CASH', ?1)", [name])?;
            Ok(())
        })
        .unwrap();
    }

    fn accounts(db: &Db) -> Vec<String> {
        db.read(|c| {
            Ok(c.prepare("SELECT id FROM accounts ORDER BY id")?
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?)
        })
        .unwrap()
    }

    #[test]
    fn the_file_is_unreadable_without_the_key() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("p").join("finance.db");
        let db = Db::open(&path, &key(1), |_| Ok(())).unwrap();
        add_account(&db, "conta-secreta");
        // Everything on disk while the app is running, write-ahead log included.
        for file in std::fs::read_dir(path.parent().unwrap()).unwrap() {
            let bytes = std::fs::read(file.unwrap().path()).unwrap();
            assert!(!bytes.windows(13).any(|w| w == b"conta-secreta"));
        }
        drop(db);
        let wrong = Db::open(&path, &key(2), |_| Ok(())).err().unwrap();
        assert!(wrong.to_string().contains("chave"), "{wrong}");
        assert_eq!(accounts(&Db::open(&path, &key(1), |_| Ok(())).unwrap()), ["conta-secreta"]);
    }

    #[test]
    fn a_failed_write_changes_nothing() {
        let db = Db::in_memory().unwrap();
        let result = db.write(|t| {
            t.execute("INSERT INTO accounts (id, source, type, name) VALUES ('a', 'manual', 'CASH', 'a')", [])?;
            invalid::<()>("não")
        });
        assert!(result.is_err() && accounts(&db).is_empty());
    }

    #[test]
    fn seeding_keeps_the_users_edits() {
        let db = Db::in_memory().unwrap();
        db.write(|t| {
            t.execute("UPDATE categories SET name = 'Feira', kind = 'income' WHERE id = 'mercado'", [])?;
            seed_categories_again(t)
        })
        .unwrap();
        let row: (String, String) = db
            .read(|c| {
                Ok(c.query_row("SELECT name, kind FROM categories WHERE id = 'mercado'", [], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?)
            })
            .unwrap();
        assert_eq!(row, ("Feira".into(), "expense".into()));
    }

    fn seed_categories_again(conn: &Connection) -> Result<()> {
        for (order, c) in (0i64..).zip(SYSTEM_CATEGORIES) {
            conn.execute(
                "UPDATE categories SET kind = ?2, sort_order = ?3 WHERE id = ?1",
                params![c.id, c.group.kind().as_str(), order],
            )?;
        }
        Ok(())
    }

    #[test]
    fn upgrades_a_database_from_the_node_version() {
        // Two migrations applied by Drizzle, with data already in it.
        let mut old = Connection::open_in_memory().unwrap();
        old.execute_batch(MIGRATIONS[0]).unwrap();
        old.execute_batch(MIGRATIONS[1]).unwrap();
        old.execute_batch(
            "CREATE TABLE __drizzle_migrations (id INTEGER, hash TEXT, created_at NUMERIC);
             INSERT INTO __drizzle_migrations VALUES (1, 'a', 1), (2, 'b', 2);
             INSERT INTO categories (id, name, kind, \"group\", sort_order) VALUES
               ('pagamento-fatura', 'Fatura', 'transfer', 'transferencia', 1),
               ('pix-terceiros', 'Pix', 'expense', 'estilo', 2);
             INSERT INTO accounts (id, source, type, name) VALUES ('legacy', 'manual', 'BANK', 'x');
             INSERT INTO transactions (id, account_id, date, description, amount_cents, category_id, category_source)
             VALUES ('auto', 'legacy', '2026-04-03', 'Pagamento de fatura', -1205, 'pix-terceiros', 'pluggy'),
                    ('mine', 'legacy', '2026-04-03', 'Pagamento de fatura', -1205, 'pix-terceiros', 'user');",
        )
        .unwrap();
        let image = Zeroizing::new(old.serialize("main").unwrap().to_vec());
        let source = open_image(image).unwrap();

        let db = Db::in_memory().unwrap();
        add_account(&db, "anterior");
        replace_all(&db, &source).unwrap();
        assert_eq!(accounts(&db), ["legacy"]);
        let categories: Vec<String> = db
            .read(|c| {
                Ok(c.prepare("SELECT category_id FROM transactions ORDER BY id")?
                    .query_map([], |r| r.get(0))?
                    .collect::<rusqlite::Result<_>>()?)
            })
            .unwrap();
        // The card bill is fixed, except where the user chose the category.
        assert_eq!(categories, ["pagamento-fatura", "pix-terceiros"]);
    }

    #[test]
    fn images_round_trip_and_foreign_files_are_refused() {
        let db = Db::in_memory().unwrap();
        add_account(&db, "a");
        let image = db.read(export_image).unwrap();
        let copy = open_image(image.clone()).unwrap();
        assert_eq!(row_counts(&copy).unwrap(), db.read(row_counts).unwrap());

        assert!(open_image(Zeroizing::new(b"nada".to_vec())).is_err());
        let mut other = Connection::open_in_memory().unwrap();
        other.execute_batch("CREATE TABLE x (y); PRAGMA user_version = 2;").unwrap();
        assert!(open_image(Zeroizing::new(other.serialize("main").unwrap().to_vec())).is_err());
        other.pragma_update(None, "user_version", 99).unwrap();
        let newer = open_image(Zeroizing::new(other.serialize("main").unwrap().to_vec())).err().unwrap();
        assert!(newer.to_string().contains("mais nova"));
    }

    #[test]
    fn refuses_files_that_would_break_the_app_or_run_sql() {
        let refused = |change: &str| {
            let db = Db::in_memory().unwrap();
            add_account(&db, "a");
            let mut file = Connection::open_in_memory().unwrap();
            let image = db.read(export_image).unwrap();
            file.deserialize_read_exact("main", image.as_slice(), image.len(), false).unwrap();
            file.execute_batch(change).unwrap();
            open_image(Zeroizing::new(file.serialize("main").unwrap().to_vec())).err().map(|e| e.to_string())
        };
        assert_eq!(refused("SELECT 1"), None);
        let insert = "INSERT INTO transactions (id, account_id, date, description, amount_cents) VALUES ('t', 'a', ";
        for (change, message) in [
            ("UPDATE accounts SET type = 'X'".to_owned(), "não reconhece"),
            (format!("{insert} '2026-02-30', 'x', 1)"), "datas inválidas"),
            (format!("{insert} '2026-02-03', 'x', 9000000000000000000)"), "fora do limite"),
            ("ALTER TABLE rules RENAME TO r; CREATE VIEW rules AS SELECT * FROM r".to_owned(), "estrutura esperada"),
            ("ALTER TABLE goals ADD COLUMN c AS (length(name))".to_owned(), "estrutura esperada"),
        ] {
            let error = refused(&change).expect(&change);
            assert!(error.contains(message), "{change}: {error}");
        }
    }

    /// The copy taken before every migration must work on the schema of that moment.
    #[test]
    fn exports_every_past_version() {
        for version in 1..=MIGRATIONS.len() {
            let old = Connection::open_in_memory().unwrap();
            migrate(&old, version).unwrap();
            seed_categories(&old).unwrap();
            old.execute_batch(
                "INSERT INTO accounts (id, source, type, name) VALUES ('a', 'manual', 'CASH', 'a');
                 INSERT INTO transactions (id, account_id, date, description, amount_cents)
                 VALUES ('t', 'a', '2026-02-03', 'x', -1);",
            )
            .unwrap();
            let current = open_image(export_image(&old).unwrap()).unwrap();
            let text: i64 = current
                .query_row("SELECT count(*) FROM transactions WHERE typeof(excluded_by_user) <> 'integer'", [], |r| {
                    r.get(0)
                })
                .unwrap();
            assert_eq!((text, row_counts(&current).unwrap()[3]), (0, ("transactions", 1)), "version {version}");
        }
    }

    #[test]
    fn backs_up_before_migrating_and_stops_if_that_fails() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("finance.db");
        {
            let conn = Connection::open(&path).unwrap();
            apply_key(&conn, &key(1)).unwrap();
            migrate(&conn, 2).unwrap();
        }
        assert!(Db::open(&path, &key(1), |_| invalid("sem espaço")).is_err());
        let mut called = 0;
        Db::open(&path, &key(1), |c| {
            called = schema_version(c)?;
            Ok(())
        })
        .unwrap();
        assert_eq!(called, 2);
        assert_eq!(Db::open(&path, &key(1), |_| Ok(())).unwrap().read(schema_version).unwrap(), MIGRATIONS.len());
        Db::open(&path, &key(1), |_| invalid("não deveria chamar")).unwrap();
    }
}
