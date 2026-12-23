//! Seven months of a fictional household, to explore the app before connecting a bank. Always the
//! same history for the same day, and every id starts with `demo-` so it can be removed cleanly.

use crate::categorize::{categorize, load_rules, target};
use crate::error::{Result, invalid};
use crate::models::{CategorySource, Status, Transaction};
use crate::statement::insert;
use finance_core::dates::{add_days, add_months, days_in_month, month_of, months_between};
use finance_core::money::Cents;
use finance_core::rules::RuleSet;
use rusqlite::{Connection, params};

pub fn clear(conn: &Connection) -> Result<()> {
    for table in ["transactions", "goal_contributions", "budgets", "rules"] {
        conn.execute(&format!("DELETE FROM {table} WHERE id LIKE 'demo-%'"), [])?;
    }
    // What the user added to a sample account or goal is real, so its owner stays.
    for (table, entries, owner) in
        [("goals", "goal_contributions", "goal_id"), ("accounts", "transactions", "account_id")]
    {
        conn.execute(
            &format!("DELETE FROM {table} WHERE id LIKE 'demo-%' AND id NOT IN (SELECT {owner} FROM {entries})"),
            [],
        )?;
    }
    Ok(())
}

pub fn exists(conn: &Connection) -> Result<bool> {
    Ok(conn.query_row("SELECT EXISTS (SELECT 1 FROM transactions WHERE id LIKE 'demo-%')", [], |r| r.get(0))?)
}

/// Small deterministic generator (SplitMix64).
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn between(&mut self, min: i64, max: i64) -> i64 {
        min + (self.next() % (max - min + 1).unsigned_abs()) as i64
    }

    fn chance(&mut self, percent: i64) -> bool {
        self.between(1, 100) <= percent
    }

    fn pick<'a>(&mut self, options: &[&'a str]) -> &'a str {
        options[(self.next() % options.len() as u64) as usize]
    }
}

const BANK: &str = "demo-checking";
const CARD: &str = "demo-card";

/// (account, day, description, cents, Pluggy category) that repeat every month.
const FIXED: &[(&str, i64, &str, Cents, &str)] = &[
    (BANK, 5, "TED SALARIO ACME TECNOLOGIA LTDA", 9_850_00, "01010000"),
    (BANK, 10, "ALUGUEL APTO PIX IMOBILIARIA", -2_800_00, "17010000"),
    (BANK, 20, "UNIMED PLANO DE SAUDE", -612_40, "200300000"),
    (CARD, 3, "SMARTFIT MENSALIDADE", -129_90, "07030001"),
    (CARD, 7, "VIVO FIBRA INTERNET", -129_90, "07010001"),
    (CARD, 8, "NETFLIX.COM", -55_90, "09020000"),
    (CARD, 14, "SPOTIFY BRASIL", -23_90, "09030000"),
];

/// Same day every month, varying amount (positive range, always money out).
const VARIABLE_BILLS: &[(i64, &str, Cents, Cents, &str)] = &[
    (6, "APLICACAO CDB LIQUIDEZ DIARIA", 800_00, 1_500_00, "03020000"),
    (12, "ENEL DISTRIBUICAO ENERGIA", 180_00, 290_00, "17020002"),
    (15, "SABESP AGUA", 70_00, 110_00, "17020001"),
    (25, "PAGAMENTO FATURA CARTAO", 2_200_00, 3_400_00, "05100000"),
];

/// (how many per month, stores, amount range, Pluggy category), on any day.
type Shopping = ((i64, i64), &'static [&'static str], (Cents, Cents), &'static str);
const SHOPPING: &[Shopping] = &[
    ((5, 8), &["PAO DE ACUCAR", "CARREFOUR HIPER", "ASSAI ATACADISTA", "HORTIFRUTI"], (60_00, 420_00), "10000000"),
    (
        (6, 12),
        &["PAG*IFOOD", "IFOOD *RESTAURANTE", "OUTBACK STEAKHOUSE", "STARBUCKS", "MADERO"],
        (25_00, 180_00),
        "11000000",
    ),
    ((4, 9), &["UBER *TRIP", "99 TAXI", "POSTO SHELL", "SEM PARAR"], (15_00, 260_00), "19000000"),
    ((1, 4), &["AMAZON MARKETPLACE", "MERCADOLIVRE", "RENNER", "SHEIN"], (50_00, 600_00), "08010000"),
    ((0, 1), &["DROGASIL", "DROGA RAIA"], (30_00, 180_00), "18020000"),
    ((0, 1), &["CINEMARK", "INGRESSO.COM", "SYMPLA EVENTO"], (40_00, 300_00), "07040003"),
];

pub fn seed(conn: &Connection, today: &str) -> Result<()> {
    let connected: i64 = conn.query_row("SELECT count(*) FROM connections", [], |r| r.get(0))?;
    if connected > 0 {
        return invalid("Este perfil já tem bancos conectados; os dados de exemplo não se misturam com eles.");
    }
    clear(conn)?;
    let end = month_of(today);
    let first = add_months(end, -6);
    let months = months_between(&first, end);
    let mut random = Random(42);

    for (id, kind, name, balance, limit) in [
        (BANK, "BANK", "Conta corrente (exemplo)", 8_432_17, None),
        (CARD, "CREDIT", "Cartão de crédito (exemplo)", 2_318_90, Some(12_000_00)),
        ("demo-savings", "INVESTMENT", "Reserva de emergência (exemplo)", 14_250_00, None),
    ] {
        conn.execute(
            "INSERT OR IGNORE INTO accounts (id, source, type, name, balance_cents, credit_limit_cents)
             VALUES (?1, 'manual', ?2, ?3, ?4, ?5)",
            params![id, kind, name, balance, limit],
        )?;
    }

    let mut entries: Vec<(&str, String, &str, Cents, &str)> = Vec::new();
    let on = |month: &str, day: i64| format!("{month}-{:02}", day.min(days_in_month(month)));
    for month in &months {
        for &(account, day, name, cents, category) in FIXED {
            entries.push((account, on(month, day), name, cents, category));
        }
        for &(day, name, min, max, category) in VARIABLE_BILLS {
            entries.push((BANK, on(month, day), name, -random.between(min, max), category));
        }
        for &((least, most), stores, (min, max), category) in SHOPPING {
            for _ in 0..random.between(least, most) {
                let day = on(month, random.between(1, 28));
                entries.push((CARD, day, random.pick(stores), -random.between(min, max), category));
            }
        }
        if random.chance(40) {
            let day = on(month, random.between(10, 25));
            entries.push((BANK, day, "PIX RECEBIDO FREELA DESIGN", random.between(800_00, 2_500_00), "05070000"));
        }
        if random.chance(30) {
            let day = on(month, random.between(1, 28));
            entries.push((BANK, day, "PIX ENVIADO MARIA DIARISTA", -random.between(180_00, 250_00), "05070000"));
        }
    }
    let trip = add_months(end, -3);
    entries.push((CARD, on(&trip, 18), "LATAM AIRLINES", -1_870_00, "12010000"));
    entries.push((CARD, on(&trip, 19), "AIRBNB * HMXYZ", -1_240_00, "12020000"));
    entries.retain(|e| e.1.as_str() <= today);

    let specs = load_rules(conn)?;
    let rules = RuleSet::new(&specs);
    // The last days stay in the review inbox, so there is something to try there.
    let reviewed_before = add_days(today, -10);
    for (index, (account, date, name, amount_cents, category)) in entries.into_iter().enumerate() {
        let created_at = format!("{date}T12:00:00.000Z");
        let mut tx = Transaction {
            id: format!("demo-{:05}", index + 1),
            account_id: account.into(),
            needs_review: date >= reviewed_before,
            date,
            description: name.into(),
            description_raw: Some(name.into()),
            merchant_name: None,
            amount_cents,
            currency: "BRL".into(),
            status: Status::Posted,
            pluggy_category_id: Some(category.into()),
            pluggy_category: None,
            category_id: None,
            category_source: CategorySource::Default,
            is_excluded: false,
            excluded_by_user: false,
            installment_number: None,
            total_installments: None,
            notes: None,
            import_format: None,
            import_reference: None,
            updated_at: created_at.clone(),
            created_at,
        };
        let auto = categorize(&target(&tx), Some(category), &rules);
        tx.category_id = Some(auto.category_id);
        tx.category_source = auto.source;
        insert(conn, &tx)?;
    }

    let created_at = format!("{first}-01T12:00:00.000Z");
    for (index, (category, cents, rollover)) in [
        ("mercado", 1_400_00, false),
        ("restaurantes", 900_00, true),
        ("transporte", 700_00, false),
        ("compras", 600_00, false),
        ("lazer", 300_00, true),
    ]
    .into_iter()
    .enumerate()
    {
        conn.execute(
            "INSERT OR IGNORE INTO budgets (id, category_id, amount_cents, rollover, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![format!("demo-b{index}"), category, cents, rollover, created_at],
        )?;
    }

    let year = |ahead| add_months(end, 12 * ahead)[..4].to_owned();
    for (id, name, icon, color, cents, date, account, priority, monthly) in [
        (
            "demo-g1",
            "Reserva de emergência",
            "shield",
            "#0ea5e9",
            30_000_00,
            Some(format!("{}-06-30", year(2))),
            Some("demo-savings"),
            1,
            (600_00, 900_00),
        ),
        (
            "demo-g2",
            "Viagem para o Japão",
            "plane",
            "#f97316",
            25_000_00,
            Some(format!("{}-10-01", year(1))),
            None,
            2,
            (900_00, 1_300_00),
        ),
        ("demo-g3", "Trocar de notebook", "laptop", "#a855f7", 9_000_00, None, None, 3, (200_00, 500_00)),
    ] {
        conn.execute(
            "INSERT OR IGNORE INTO goals (id, name, icon, color, target_cents, target_date, linked_account_id, priority)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![id, name, icon, color, cents, date, account, priority],
        )?;
        for month in &months[1..] {
            let date = on(month, 6);
            if date.as_str() <= today {
                conn.execute(
                    "INSERT INTO goal_contributions (id, goal_id, date, amount_cents) VALUES (?1, ?2, ?3, ?4)",
                    params![format!("demo-c-{id}-{month}"), id, date, random.between(monthly.0, monthly.1)],
                )?;
            }
        }
    }
    conn.execute(
        "INSERT INTO rules (id, name, pattern, set_category_id, set_description, priority)
         VALUES ('demo-r1', 'Diarista é Moradia', 'diarista', 'moradia', 'Diarista', 10)",
        [],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{Db, row_counts};
    use crate::insights::dashboard;

    #[test]
    fn fills_every_screen_and_leaves_no_trace() {
        let db = Db::in_memory().unwrap();
        let before = db.read(row_counts).unwrap();
        db.write(|t| seed(t, "2026-12-09")).unwrap();
        // Running again replaces instead of duplicating.
        db.write(|t| seed(t, "2026-12-09")).unwrap();
        let d = db.read(|c| dashboard(c, "2026-12", "2026-12-09", None)).unwrap();
        assert!(d.summary.income_cents >= 9_850_00 && d.summary.expense_cents > 0);
        assert!(d.series.iter().all(|m| m.summary.expense_cents > 0));
        assert_eq!((d.accounts.len(), d.budgets.len(), d.goals.len()), (3, 5, 3));
        assert!(d.review_count > 0 && !d.planning.upcoming.is_empty() && d.planning.reserve.target_cents > 0);
        db.write(|t| clear(t)).unwrap();
        assert_eq!(db.read(row_counts).unwrap(), before);
    }
}
