//! Scopes and consolidated numbers over the same data, all in May/2026:
//!   Nubank: checking +5.000,00 salary and −45,90; card −200,00, owes 200,00
//!   Itaú: checking −120,00, balance 3.000,00 · wallet (manual): −30,00, balance 100,00

use crate::accounts::{NetWorth, create_manual, net_worth, rename, set_hidden};
use crate::db::Db;
use crate::insights::{Dashboard, account_breakdown, dashboard};
use crate::models::{AccountType, Trigger};
use crate::pluggy::tests::{FakeBank, account, item, tx};
use crate::scope::{AccountScope, resolve, tree};
use crate::sync::sync;
use crate::transactions::{
    Filters, NewTransaction, count_needs_review, create_manual as add_transaction, delete_manual, list, mark_reviewed,
    set_category, set_excluded,
};
use crate::{budgets, categories, goals, rules, settings};
use finance_core::categories::Group;
use serde_json::json;

const MONTH: &str = "2026-05";
const TODAY: &str = "2026-05-31";

fn setup() -> (Db, String) {
    let db = Db::in_memory().unwrap();
    let nubank = json!({ "id": 212, "name": "Nubank", "imageUrl": "https://x/nu.svg", "primaryColor": "820ad1" });
    let bank = FakeBank {
        items: vec![
            item(json!({ "id": "item-nu", "connector": nubank })),
            item(json!({ "id": "item-it", "connector": { "id": 201, "name": "Itaú" } })),
        ],
        accounts: vec![
            account(json!({ "id": "nu-chk", "itemId": "item-nu", "name": "Conta Nubank", "balance": 4954.1 })),
            account(
                json!({ "id": "nu-card", "itemId": "item-nu", "type": "CREDIT", "name": "Cartão Nubank", "balance": 200 }),
            ),
            account(json!({ "id": "it-chk", "itemId": "item-it", "name": "Conta Corrente", "balance": 3000 })),
        ],
        transactions: vec![
            tx(
                json!({ "id": "t1", "accountId": "nu-chk", "type": "CREDIT", "amount": 5000, "description": "SALARIO", "descriptionRaw": "TED SALARIO", "categoryId": "01010000" }),
            ),
            tx(json!({ "id": "t2", "accountId": "nu-chk", "amount": -45.9 })),
            tx(json!({ "id": "t3", "accountId": "nu-card", "amount": -200 })),
            tx(json!({ "id": "t4", "accountId": "it-chk", "amount": -120 })),
        ],
        ..FakeBank::default()
    };
    sync(&db, &bank, Trigger::Manual, None).unwrap();
    let wallet = db
        .write(|t| {
            let wallet = create_manual(t, "Carteira", AccountType::Cash, 100_00)?;
            add(t, &wallet, "2026-05-12", "Feira", -30_00, Some("mercado"))?;
            Ok(wallet)
        })
        .unwrap();
    (db, wallet)
}

fn add(
    conn: &rusqlite::Connection,
    account_id: &str,
    date: &str,
    description: &str,
    amount_cents: i64,
    category_id: Option<&str>,
) -> crate::Result<String> {
    add_transaction(conn, &NewTransaction { account_id, date, description, amount_cents, category_id })
}

fn scope(db: &Db, key: &str) -> AccountScope {
    db.read(|c| resolve(c, key)).unwrap()
}

fn view(db: &Db, key: &str) -> Dashboard {
    db.read(|c| dashboard(c, MONTH, TODAY, scope_ids(c, key)?.as_deref())).unwrap()
}

fn scope_ids(conn: &rusqlite::Connection, key: &str) -> crate::Result<Option<Vec<String>>> {
    Ok(resolve(conn, key)?.account_ids)
}

#[test]
fn scopes_resolve_to_accounts() {
    let (db, wallet) = setup();
    let all = scope(&db, "all");
    assert!(all.account_ids.is_none() && all.detail.contains("4 contas"));
    let nubank = scope(&db, "conn:item-nu");
    assert_eq!((nubank.label.as_str(), nubank.image_url.as_deref()), ("Nubank", Some("https://x/nu.svg")));
    assert_eq!(nubank.account_ids.unwrap(), ["nu-chk", "nu-card"]);
    assert_eq!(scope(&db, "acc:it-chk").detail, "Itaú");
    assert_eq!(scope(&db, "manual").account_ids.unwrap(), [wallet]);
    db.write(|t| rename(t, "it-chk", "Itaú salário")).unwrap();
    assert_eq!(scope(&db, "acc:it-chk").label, "Itaú salário");
}

#[test]
fn stale_scopes_fall_back_to_everything() {
    let (db, _) = setup();
    db.write(|t| set_hidden(t, "it-chk", true)).unwrap();
    for key in ["conn:item-gone", "acc:it-chk", "acc:nope", "conn:item-it", "lixo", ""] {
        assert_eq!(scope(&db, key).kind, "all", "{key}");
    }
    let tree = db.read(tree).unwrap();
    assert_eq!((tree.institutions.len(), tree.manual.len(), tree.total_accounts), (1, 1, 3));
}

#[test]
fn the_parts_add_up_to_the_whole() {
    let (db, _) = setup();
    let expense = |key| view(&db, key).summary.expense_cents;
    assert_eq!((expense("conn:item-nu"), expense("conn:item-it"), expense("manual")), (245_90, 120_00, 30_00));
    let all = view(&db, "all");
    assert_eq!((all.summary.expense_cents, all.summary.income_cents), (395_90, 5_000_00));
    let rows = db.read(|c| account_breakdown(c, MONTH, None)).unwrap();
    assert_eq!(rows.iter().map(|r| r.summary.expense_cents).sum::<i64>(), 395_90);
    assert_eq!(all.categories.iter().map(|c| c.spent_cents).sum::<i64>(), 395_90);
    assert_eq!(view(&db, "acc:nu-card").summary.income_cents, 0);
}

#[test]
fn net_worth_subtracts_card_debt() {
    let (db, _) = setup();
    let of = |key: &str| db.read(|c| net_worth(c, scope_ids(c, key)?.as_deref())).unwrap();
    let nubank = NetWorth { assets_cents: 4_954_10, liabilities_cents: 200_00, net_worth_cents: 4_754_10 };
    assert_eq!(of("conn:item-nu"), nubank);
    assert_eq!(of("all").net_worth_cents, 4_954_10 - 200_00 + 3_000_00 + 100_00);
}

#[test]
fn plans_ignore_the_scope() {
    let (db, _) = setup();
    let safe = |key| view(&db, key).planning.safe.safe_to_spend_cents;
    assert_eq!(safe("conn:item-it"), safe("all"));
}

#[test]
fn card_bills_without_a_card_account_are_pointed_out() {
    let db = Db::in_memory().unwrap();
    let account = db.write(|t| create_manual(t, "Conta", AccountType::Bank, 0)).unwrap();
    for month in ["2026-02", "2026-03", "2026-04"] {
        db.write(|t| add(t, &account, &format!("{month}-10"), "Fatura", -300_00, Some("pagamento-fatura"))).unwrap();
    }
    assert_eq!(view(&db, "all").planning.unseen_card_cents, 300_00);
    db.write(|t| create_manual(t, "Cartão", AccountType::Credit, 0)).unwrap();
    assert_eq!(view(&db, "all").planning.unseen_card_cents, 0);
}

#[test]
fn transaction_filters() {
    let (db, wallet) = setup();
    let find =
        |filters: Filters<'_>| db.read(|c| list(c, &Filters { month: Some(MONTH), limit: 50, ..filters })).unwrap();
    let nubank = ["nu-chk".to_owned(), "nu-card".to_owned()];
    let page = find(Filters { account_ids: Some(&nubank), ..Filters::default() });
    assert_eq!((page.total, page.net_cents), (3, 5_000_00 - 45_90 - 200_00));
    assert!(page.rows.iter().all(|r| r.institution.as_ref().unwrap().name == "Nubank"));
    // An account outside the scope shows nothing instead of leaking the others.
    assert_eq!(find(Filters { account_ids: Some(&[]), ..Filters::default() }).total, 0);
    assert_eq!(find(Filters { search: Some("FEIRA"), ..Filters::default() }).total, 1);
    assert_eq!(find(Filters { search: Some("%"), ..Filters::default() }).total, 5);
    assert_eq!(find(Filters { category_id: Some("mercado"), ..Filters::default() }).total, 1);

    // Totals cover the whole filter even when the rows are limited; hidden ones do not count.
    db.write(|t| set_excluded(t, "t3", true)).unwrap();
    let limited = db.read(|c| list(c, &Filters { month: Some(MONTH), limit: 1, ..Filters::default() })).unwrap();
    assert_eq!((limited.rows.len(), limited.total, limited.net_cents), (1, 5, 5_000_00 - 45_90 - 120_00 - 30_00));
    assert_eq!(db.read(|c| count_needs_review(c, Some(&[wallet]))).unwrap(), 0);
}

#[test]
fn manual_entries_only_in_manual_accounts() {
    let (db, wallet) = setup();
    let add = |account: &str, cents, category| db.write(|t| add(t, account, "2026-05-01", "x", cents, category));
    assert!(add("it-chk", -1, None).is_err());
    assert!(add(&wallet, 0, None).is_err());
    assert!(add(&wallet, -1, Some("inexistente")).unwrap_err().to_string().contains("Categoria"));
    let id = add(&wallet, -1, None).unwrap();
    db.write(|t| delete_manual(t, &id)).unwrap();
    assert!(db.write(|t| delete_manual(t, "t1")).is_err());
    assert!(db.write(|t| set_category(t, &["t1".into()], "inexistente")).is_err());
    assert_eq!(db.write(|t| mark_reviewed(t, &["t1".into(), "sumiu".into()])).unwrap(), 1);
}

#[test]
fn categories_keep_the_reports_consistent() {
    let (db, wallet) = setup();
    let create = |name: &str| db.write(|t| categories::create(t, name, Group::Renda, None)).unwrap();
    assert!(create("Freela").created);
    assert_eq!(create("freela"), categories::Created { id: "freela".into(), created: false });

    let regroup = |group| db.write(|t| categories::update(t, "pix-terceiros", Some("Pix (contas)"), Some(group), None));
    regroup(Group::Essencial).unwrap();
    assert!(regroup(Group::Renda).unwrap_err().to_string().contains("mesmo tipo"));
    assert!(db.write(|t| categories::delete(t, "mercado")).is_err());

    let hobby = db.write(|t| categories::create(t, "Hobby", Group::Estilo, Some("#112233"))).unwrap().id;
    db.write(|t| {
        add(t, &wallet, "2026-05-20", "Tintas", -50_00, Some(&hobby))?;
        budgets::upsert(t, &hobby, 100_00, false)?;
        categories::delete(t, &hobby)
    })
    .unwrap();
    let paint = db.read(|c| list(c, &Filters { search: Some("Tintas"), limit: 1, ..Filters::default() })).unwrap();
    assert_eq!((paint.rows[0].tx.category_id.as_deref(), paint.rows[0].tx.needs_review), (Some("outros"), true));
    assert!(view(&db, "all").budgets.is_empty());
}

#[test]
fn budgets_carry_over_and_suggest() {
    let (db, wallet) = setup();
    db.write(|t| {
        for month in ["2026-02", "2026-03", "2026-04"] {
            add(t, &wallet, &format!("{month}-10"), "Feira", -400_00, Some("mercado"))?;
        }
        budgets::upsert(t, "mercado", 500_00, true)?;
        t.execute("UPDATE budgets SET created_at = '2026-03-15T00:00:00Z'", [])?;
        Ok(())
    })
    .unwrap();
    let budget = db.read(|c| budgets::list(c, MONTH, TODAY)).unwrap().remove(0);
    // 100,00 left in March and in April.
    assert_eq!((budget.spent_cents, budget.carryover_cents, budget.status.available_cents), (30_00, 200_00, 700_00));

    let suggested = || db.read(|c| budgets::suggestions(c, MONTH)).unwrap();
    assert!(suggested().is_empty());
    db.write(|t| budgets::delete(t, "mercado")).unwrap();
    assert_eq!(suggested()[0].history, [400_00, 400_00, 400_00]);
    assert!(db.write(|t| budgets::upsert(t, "salario", 1, false)).is_err());
    assert!(db.write(|t| budgets::upsert(t, "mercado", 0, false)).is_err());
}

#[test]
fn goals_follow_contributions_or_an_account() {
    let (db, wallet) = setup();
    let create = |linked: Option<&str>| {
        let goal = goals::NewGoal {
            name: "Viagem",
            icon: "plane",
            color: "#10b981",
            target_cents: 1_000_00,
            target_date: Some("2026-10-01"),
            linked_account_id: linked,
            initial_cents: 400_00,
        };
        db.write(|t| goals::create(t, &goal, TODAY)).unwrap()
    };
    let find =
        |id: &str| db.read(|c| goals::list(c, true, TODAY)).unwrap().into_iter().find(|g| g.goal.id == id).unwrap();
    let (own, linked) = (create(None), create(Some(&wallet)));
    assert_eq!((find(&own).saved_cents, find(&linked).saved_cents), (400_00, 100_00));
    db.write(|t| goals::contribute(t, &own, 600_00, None, TODAY)).unwrap();
    assert_eq!(find(&own).goal.status.as_str(), "achieved");
    assert!(db.write(|t| goals::contribute(t, "sumiu", 1, None, TODAY)).is_err());
}

#[test]
fn rules_do_not_hide_again_what_the_user_brought_back() {
    let (db, _) = setup();
    let hide = rules::NewRule {
        name: "r".into(),
        pattern: "ifood".into(),
        set_excluded: Some(true),
        ..rules::NewRule::default()
    };
    assert_eq!(db.write(|t| rules::create(t, hide, true)).unwrap().changed, 3);
    let hidden = || {
        db.read(|c| {
            Ok(c.prepare("SELECT id FROM transactions WHERE is_excluded")?
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?)
        })
    };
    let first = hidden().unwrap().remove(0);
    db.write(|t| set_excluded(t, &first, false)).unwrap();
    assert_eq!(db.write(|t| crate::categorize::reapply_rules(t, None)).unwrap(), 0);
    assert_eq!(hidden().unwrap().len(), 2);
}

#[test]
fn rules_reapply_without_touching_the_users_choices() {
    let (db, _) = setup();
    db.write(|t| set_category(t, &["t2".into()], "lazer")).unwrap();
    let rule = |pattern: &str, category: Option<&str>| rules::NewRule {
        name: "r".into(),
        pattern: pattern.into(),
        set_category_id: category.map(String::from),
        ..rules::NewRule::default()
    };
    let created = db.write(|t| rules::create(t, rule("ifood", Some("compras")), true)).unwrap();
    assert_eq!(created.changed, 2);
    assert_eq!(db.read(rules::list).unwrap()[0].rule.times_applied, 2);
    let error = |r| db.write(|t| rules::create(t, r, true)).err().unwrap().to_string();
    assert!(error(rule("x", None)).contains("ação"));
    assert!(error(rule(" ", Some("compras"))).contains("texto ou uma faixa"));
    let broken = rules::NewRule { match_type: finance_core::rules::MatchType::Regex, ..rule("(", Some("compras")) };
    assert!(error(broken).contains("regular"));
}

#[test]
fn the_informed_income_replaces_the_average() {
    let (db, _) = setup();
    let income = || db.read(|c| crate::insights::expected_monthly_income(c, "2026-06")).unwrap();
    assert_eq!(income(), 5_000_00);
    db.write(|t| settings::set(t, settings::EXPECTED_INCOME, &7_000_00)).unwrap();
    assert_eq!(income(), 7_000_00);
}
