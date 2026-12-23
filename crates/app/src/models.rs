//! Rows as stored. They serialize in camelCase, the shape the screens read.

use crate::error::{Result, invalid};
use finance_core::categories::{Group, Kind};
use finance_core::rules::{Direction, MatchType, RuleSpec};
use finance_core::text_enum;
use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ValueRef};
use rusqlite::{Connection as Sqlite, Params, Row};
use serde::Serialize;

text_enum!(Source { Pluggy = "pluggy", Manual = "manual" });
text_enum!(AccountType { Bank = "BANK", Credit = "CREDIT", Investment = "INVESTMENT", Cash = "CASH" });
text_enum!(CategorySource { Pluggy = "pluggy", Rule = "rule", User = "user", Default = "default" });
text_enum!(Status { Pending = "PENDING", Posted = "POSTED" });
text_enum!(ImportFormat { Csv = "csv", Ofx = "ofx" });
text_enum!(GoalStatus { Active = "active", Achieved = "achieved", Archived = "archived" });
text_enum!(SyncStatus { Running = "running", Success = "success", Partial = "partial", Error = "error" });
text_enum!(Trigger { Manual = "manual", Cli = "cli", Connect = "connect", Mcp = "mcp" });

/// A value readable from one column.
pub trait Column: Sized {
    fn read(value: ValueRef<'_>) -> FromSqlResult<Self>;
}

macro_rules! plain_columns { ($($ty:ty),+) => { $(impl Column for $ty {
    fn read(value: ValueRef<'_>) -> FromSqlResult<Self> { Self::column_result(value) }
})+ } }
plain_columns!(i64, bool, String);

macro_rules! text_columns { ($($ty:ty),+) => { $(impl Column for $ty {
    fn read(value: ValueRef<'_>) -> FromSqlResult<Self> {
        Self::parse(value.as_str()?).ok_or(FromSqlError::InvalidType)
    }
})+ } }
text_columns!(
    Source,
    AccountType,
    CategorySource,
    Status,
    ImportFormat,
    GoalStatus,
    SyncStatus,
    Trigger,
    Kind,
    Group,
    MatchType,
    Direction
);

impl<T: Column> Column for Option<T> {
    fn read(value: ValueRef<'_>) -> FromSqlResult<Self> {
        if matches!(value, ValueRef::Null) { Ok(None) } else { T::read(value).map(Some) }
    }
}

pub fn get<T: Column>(row: &Row<'_>, index: usize) -> rusqlite::Result<T> {
    let value = row.get_ref(index)?;
    T::read(value).map_err(|e| rusqlite::Error::FromSqlConversionFailure(index, value.data_type(), Box::new(e)))
}

pub fn all<T>(
    conn: &Sqlite,
    sql: &str,
    params: impl Params,
    map: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
) -> Result<Vec<T>> {
    Ok(conn.prepare_cached(sql)?.query_map(params, map)?.collect::<rusqlite::Result<_>>()?)
}

pub fn first<T>(
    conn: &Sqlite,
    sql: &str,
    params: impl Params,
    map: impl FnOnce(&Row<'_>) -> rusqlite::Result<T>,
) -> Result<Option<T>> {
    use rusqlite::OptionalExtension;
    Ok(conn.prepare_cached(sql)?.query_row(params, map).optional()?)
}

macro_rules! table {
    ($(#[$meta:meta])* $name:ident { $($(#[$fmeta:meta])* $field:ident: $ty:ty),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq, Eq, Serialize)]
        #[serde(rename_all = "camelCase")]
        pub struct $name { $($(#[$fmeta])* pub $field: $ty),+ }

        impl $name {
            pub const WIDTH: usize = [$(stringify!($field)),+].len();

            /// Column list for a SELECT, qualified by the table's alias.
            pub fn columns(alias: &str) -> String {
                [$(stringify!($field)),+].map(|c| format!("{alias}.\"{}\"", c.trim_start_matches("r#"))).join(", ")
            }

            /// Reads the columns starting at `at`, in the order given by [`Self::columns`].
            #[allow(unused_assignments)]
            pub fn read(row: &Row<'_>, at: usize) -> rusqlite::Result<Self> {
                let mut index = at;
                $(let $field = get::<$ty>(row, index)?; index += 1;)+
                Ok(Self { $($field),+ })
            }

            /// For the optional side of a LEFT JOIN: `None` when there was no row.
            pub fn read_joined(row: &Row<'_>, at: usize) -> rusqlite::Result<Option<Self>> {
                if matches!(row.get_ref(at)?, ValueRef::Null) { Ok(None) } else { Self::read(row, at).map(Some) }
            }
        }
    };
}

table!(
    /// One consented connection to one institution (a Pluggy "Item").
    Connection {
        id: String,
        connector_id: i64,
        connector_name: String,
        display_name: Option<String>,
        connector_image_url: Option<String>,
        primary_color: Option<String>,
        is_sandbox: bool,
        status: String,
        execution_status: Option<String>,
        error_message: Option<String>,
        last_updated_at: Option<String>,
        consent_expires_at: Option<String>,
    }
);

table!(Account {
    id: String,
    connection_id: Option<String>,
    source: Source,
    r#type: AccountType,
    subtype: Option<String>,
    name: String,
    display_name: Option<String>,
    number: Option<String>,
    currency: String,
    /// Bank: available balance. Credit card: amount owed (positive).
    balance_cents: i64,
    credit_limit_cents: Option<i64>,
    is_hidden: bool,
    include_in_net_worth: bool,
});

table!(Category {
    id: String,
    name: String,
    kind: Kind,
    group: Group,
    icon: String,
    color: String,
    sort_order: i64,
    is_system: bool,
});

table!(Transaction {
    id: String,
    account_id: String,
    date: String,
    description: String,
    description_raw: Option<String>,
    merchant_name: Option<String>,
    amount_cents: i64,
    currency: String,
    status: Status,
    pluggy_category_id: Option<String>,
    pluggy_category: Option<String>,
    category_id: Option<String>,
    category_source: CategorySource,
    is_excluded: bool,
    /// The user decided `is_excluded`, so rules leave it alone.
    excluded_by_user: bool,
    needs_review: bool,
    installment_number: Option<i64>,
    total_installments: Option<i64>,
    notes: Option<String>,
    import_format: Option<ImportFormat>,
    import_reference: Option<String>,
    created_at: String,
    updated_at: String,
});

table!(Rule {
    id: String,
    name: String,
    priority: i64,
    enabled: bool,
    match_type: MatchType,
    pattern: String,
    direction: Direction,
    min_amount_cents: Option<i64>,
    max_amount_cents: Option<i64>,
    account_id: Option<String>,
    set_category_id: Option<String>,
    set_description: Option<String>,
    set_excluded: Option<bool>,
    times_applied: i64,
    created_at: String,
});

table!(Budget { id: String, category_id: String, amount_cents: i64, rollover: bool, created_at: String });

table!(Goal {
    id: String,
    name: String,
    icon: String,
    color: String,
    target_cents: i64,
    target_date: Option<String>,
    linked_account_id: Option<String>,
    status: GoalStatus,
    priority: i64,
});

table!(SyncRun {
    id: String,
    started_at: String,
    finished_at: Option<String>,
    status: SyncStatus,
    trigger: Trigger,
    connections_synced: i64,
    accounts_synced: i64,
    transactions_created: i64,
    transactions_updated: i64,
    transactions_removed: i64,
    log: Option<String>,
});

/// Whether every row can be read back: data from a file is only accepted if the screens will open.
pub fn check_readable(conn: &Sqlite) -> Result<()> {
    macro_rules! read_all { ($($model:ident in $table:literal),+ $(,)?) => { $(
        let sql = format!("SELECT {} FROM {} t", $model::columns("t"), $table);
        let mut select = conn.prepare(&sql)?;
        let mut rows = select.query([])?;
        while let Some(row) = rows.next()? {
            if $model::read(row, 0).is_err() {
                return invalid("O arquivo tem registros que este aplicativo não reconhece. Nada foi alterado.");
            }
        }
    )+ } }
    read_all!(
        Connection in "connections",
        Account in "accounts",
        Category in "categories",
        Transaction in "transactions",
        Rule in "rules",
        Budget in "budgets",
        Goal in "goals",
        SyncRun in "sync_runs",
    );
    for (table, column) in [("transactions", "date"), ("goal_contributions", "date"), ("goals", "target_date")] {
        let sql = format!("SELECT 1 FROM {table} WHERE {column} IS NOT NULL AND date({column}) IS NOT {column}");
        if conn.prepare(&sql)?.exists([])? {
            return invalid("O arquivo tem datas inválidas. Nada foi alterado.");
        }
    }
    let amounts = [
        ("accounts", "balance_cents"),
        ("transactions", "amount_cents"),
        ("budgets", "amount_cents"),
        ("goals", "target_cents"),
        ("goal_contributions", "amount_cents"),
    ];
    for (table, column) in amounts {
        let sql =
            format!("SELECT 1 FROM {table} WHERE typeof({column}) <> 'integer' OR {column} NOT BETWEEN -?1 AND ?1");
        if conn.prepare(&sql)?.exists([finance_core::money::MAX_CENTS])? {
            return invalid("O arquivo tem valores fora do limite. Nada foi alterado.");
        }
    }
    Ok(())
}

impl Account {
    pub fn label(&self) -> &str {
        self.display_name.as_deref().unwrap_or(&self.name)
    }
}

impl From<Rule> for RuleSpec {
    fn from(r: Rule) -> Self {
        Self {
            id: r.id,
            priority: r.priority,
            enabled: r.enabled,
            match_type: r.match_type,
            pattern: r.pattern,
            direction: r.direction,
            min_amount_cents: r.min_amount_cents,
            max_amount_cents: r.max_amount_cents,
            account_id: r.account_id,
            set_category_id: r.set_category_id,
            set_description: r.set_description,
            set_excluded: r.set_excluded,
        }
    }
}
