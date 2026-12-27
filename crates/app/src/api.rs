//! Everything the window can ask for, as `call(app, name, args)`. One entry per screen (it brings
//! all the screen shows, already calculated) and one per action. Money typed by the user arrives
//! as text ("1.234,56") and is converted here, once.

use crate::app::{App, AssistantConfig, BankConfig};
use crate::backup::{self, Schedule};
use crate::claude::ClaudeCode;
use crate::clock::today;
use crate::db::row_counts;
use crate::error::{Result, invalid};
use crate::models::{Account, AccountType, Connection as BankConnection, GoalStatus, Trigger};
use crate::pluggy::Access;
use crate::scope::{self, brand};
use crate::sync::{BROKEN, SyncReport};
use crate::transactions::{self as tx, Filters, NewTransaction};
use crate::{accounts, assistant, budgets, categories, demo, goals, insights, rules, settings, statement, validate};
use finance_core::cashflow::Summary;
use finance_core::categories::Group;
use finance_core::connectors::group_banks;
use finance_core::dates::month_of;
use finance_core::institutions::{Branding, is_aggregator};
use finance_core::money::{Cents, MAX_CENTS, parse_brl};
use finance_core::recurring::monthly_equivalent;
use finance_core::rules::{Direction, MatchType};
use finance_core::scope::intersect_accounts;
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{Value, json};
use std::path::Path;

/// Arguments by name. Forms send text; an empty field is the same as a missing one.
struct Args(Value);

impl Args {
    fn text(&self, name: &str) -> Option<&str> {
        self.0[name].as_str().map(str::trim).filter(|t| !t.is_empty())
    }

    fn required(&self, name: &str) -> Result<&str> {
        self.text(name).map_or_else(|| invalid("Preencha os campos obrigatórios."), Ok)
    }

    fn flag(&self, name: &str) -> bool {
        self.0[name] == true || matches!(self.0[name].as_str(), Some("on" | "true"))
    }

    fn ids(&self, name: &str) -> Vec<String> {
        let items = self.0[name].as_array();
        items.into_iter().flatten().filter_map(|v| v.as_str().map(String::from)).collect()
    }

    /// Typed by the user, any sign.
    fn money(&self, name: &str) -> Result<Option<Cents>> {
        let Some(text) = self.text(name) else { return Ok(None) };
        match parse_brl(text) {
            Some(cents) => Ok(Some(cents)),
            None => invalid(format!("Valor inválido: “{text}”. Use, por exemplo, 1.234,56.")),
        }
    }

    fn amount(&self, name: &str) -> Result<Cents> {
        self.money(name)?.map_or_else(|| invalid("Informe o valor."), |c| Ok(c.abs()))
    }

    fn cents(&self, name: &str) -> Result<Cents> {
        let cents = self.0[name].as_i64().filter(|c| c.abs() <= MAX_CENTS);
        cents.map_or_else(|| invalid("Valor inválido."), Ok)
    }

    /// The month asked for, or the current one.
    fn month(&self) -> Result<String> {
        match self.text("month") {
            Some(month) => validate::month(month).map(String::from),
            None => Ok(month_of(&today()).to_owned()),
        }
    }

    fn choice<T>(&self, name: &str, parse: fn(&str) -> Option<T>, default: T) -> Result<T> {
        match self.text(name) {
            None => Ok(default),
            Some(text) => parse(text).map_or_else(|| invalid("Opção inválida."), Ok),
        }
    }
}

fn reply(value: impl Serialize) -> Result<Value> {
    serde_json::to_value(value).or_else(|_| invalid("Falha ao preparar a resposta."))
}

/// Actions answer with an optional sentence for the user.
fn done(message: impl Into<String>) -> Result<Value> {
    Ok(json!({ "message": message.into() }))
}

const DONE: Value = Value::Null;

pub fn call(app: &App, name: &str, args: Value) -> Result<Value> {
    let a = Args(args);
    let db = &app.db;
    match name {
        // ---- screens
        "shell" => shell(app, &a),
        "overview" => {
            let month = a.month()?;
            db.read(|c| reply(insights::dashboard(c, &month, &today(), ids(c, &a)?.as_deref())?))
        }
        "transactions" => db.read(|c| reply(list_transactions(c, &a)?)),
        "budgets" => {
            let month = a.month()?;
            db.read(|c| {
                let views = budgets::list(c, &month, &today())?;
                Ok(json!({
                    "spentCents": views.iter().map(|v| v.spent_cents).sum::<Cents>(),
                    "availableCents": views.iter().map(|v| v.status.available_cents).sum::<Cents>(),
                    "budgets": views,
                    "suggestions": budgets::suggestions(c, &month)?,
                    "categories": categories::list(c)?,
                }))
            })
        }
        "goals" => db.read(|c| {
            let goals = goals::list(c, false, &today())?;
            Ok(json!({
                "monthlyNeedCents": goals::planned_monthly_savings(&goals),
                "goals": goals,
                "accounts": accounts::list(c, false)?,
            }))
        }),
        "planning" => db.read(|c| reply(insights::planning(c, month_of(&today()), &today())?)),
        "recurring" => db.read(|c| recurring_screen(c, &a)),
        "rules" => db.read(|c| Ok(json!({ "rules": rules::list(c)?, "categories": categories::list(c)? }))),
        "reports" => {
            let month = a.month()?;
            db.read(|c| {
                let ids = ids(c, &a)?;
                let series = insights::cashflow_series(c, &month, 12, ids.as_deref())?;
                let total = |pick: fn(&Summary) -> Cents| series.iter().map(|m| pick(&m.summary)).sum::<Cents>();
                Ok(json!({
                    "incomeCents": total(|s| s.income_cents),
                    "expenseCents": total(|s| s.expense_cents),
                    "investedCents": total(|s| s.invested_cents),
                    "series": series,
                    "categories": insights::category_breakdown(c, &month, ids.as_deref())?,
                    "accounts": insights::account_breakdown(c, &month, ids.as_deref())?,
                }))
            })
        }
        "accounts" => db.read(accounts_screen),
        "categories" => db.read(|c| reply(categories::list_with_usage(c)?)),
        "settings" => settings_screen(app),

        // ---- transactions
        "transaction_set_category" => {
            let category = a.required("categoryId")?;
            db.write(|t| tx::set_category(t, &a.ids("ids"), category)).map(|_| DONE)
        }
        "transaction_set_description" => {
            db.write(|t| tx::set_description(t, a.required("id")?, a.required("description")?)).map(|()| DONE)
        }
        "transaction_set_notes" => {
            db.write(|t| tx::set_notes(t, a.required("id")?, a.text("notes").unwrap_or(""))).map(|()| DONE)
        }
        "transaction_set_excluded" => {
            db.write(|t| tx::set_excluded(t, a.required("id")?, a.flag("excluded"))).map(|()| DONE)
        }
        "transactions_mark_reviewed" => {
            let changed = db.write(|t| tx::mark_reviewed(t, &a.ids("ids")))?;
            done(format!("{changed} revisadas"))
        }
        "transaction_create" => {
            let amount = a.amount("amount")?;
            let new = NewTransaction {
                account_id: a.required("accountId")?,
                date: a.required("date")?,
                description: a.required("description")?,
                amount_cents: if a.text("direction") == Some("in") { amount } else { -amount },
                category_id: a.text("categoryId"),
            };
            db.write(|t| tx::create_manual(t, &new)).map(|_| DONE)
        }
        "transaction_delete" => db.write(|t| tx::delete_manual(t, a.required("id")?)).map(|()| DONE),
        "statement_import" => {
            let path = Path::new(a.required("path")?);
            if std::fs::metadata(path)?.len() > statement::MAX_BYTES as u64 {
                return invalid("Use um arquivo de até 10 MiB.");
            }
            let bytes = std::fs::read(path)?;
            let report = db.write(|t| statement::import(t, a.required("accountId")?, &bytes))?;
            done(format!("{} importados, {} já existentes.", report.inserted, report.skipped))
        }
        "statement_export" => {
            let csv = db.read(|c| statement::export(c, a.required("accountId")?))?;
            crate::vault::write_atomically(Path::new(a.required("path")?), csv.as_bytes())?;
            done("Lançamentos exportados. O arquivo não é criptografado: guarde-o com cuidado.")
        }

        // ---- rules and assistant
        "rule_create" => {
            let new = rules::NewRule {
                name: a.text("name").or(a.text("pattern")).unwrap_or("Faixa de valor").to_owned(),
                pattern: a.text("pattern").unwrap_or("").to_owned(),
                match_type: a.choice("matchType", MatchType::parse, MatchType::Contains)?,
                direction: a.choice("direction", Direction::parse, Direction::Any)?,
                min_amount_cents: a.money("minAmount")?.map(Cents::abs),
                max_amount_cents: a.money("maxAmount")?.map(Cents::abs),
                set_category_id: a.text("setCategoryId").map(String::from),
                set_description: a.text("setDescription").map(String::from),
                set_excluded: a.flag("setExcluded").then_some(true),
                ..rules::NewRule::default()
            };
            let created = db.write(|t| rules::create(t, new, true))?;
            done(format!("Regra criada · {} transações atualizadas", created.changed))
        }
        "rule_suggest" => {
            let (pattern, direction) = db.read(|c| rules::suggest(c, a.required("id")?))?;
            Ok(json!({ "pattern": pattern, "direction": direction }))
        }
        "rule_toggle" => db.write(|t| rules::set_enabled(t, a.required("id")?, a.flag("enabled"))).map(|()| DONE),
        "rule_delete" => db.write(|t| rules::delete(t, a.required("id")?)).map(|()| DONE),
        "rules_reapply" => {
            let changed = db.write(|t| crate::categorize::reapply_rules(t, None))?;
            done(format!("{changed} transações recategorizadas"))
        }
        "assistant_interpret" => reply(app.interpret(a.text("instruction").unwrap_or(""))?),
        "assistant_apply" => {
            let Ok(command) = serde_json::from_value(a.0["command"].clone()) else {
                return invalid("Pedido inválido: refaça a prévia.");
            };
            let applied = db.write(|t| assistant::apply(t, &command))?;
            let rule = if applied.rule_created { " · regra criada para as próximas" } else { "" };
            done(format!("{} transações → {}{rule}", applied.changed, applied.category_name))
        }

        // ---- categories, budgets, goals
        "category_create" => {
            let group = a.choice("group", Group::parse, Group::Estilo)?;
            let created = db.write(|t| categories::create(t, a.required("name")?, group, a.text("color")))?;
            done(if created.created { "Categoria criada" } else { "Já existia uma categoria com esse nome" })
        }
        "category_update" => {
            let group = a.text("group").map(|_| a.choice("group", Group::parse, Group::Estilo)).transpose()?;
            db.write(|t| categories::update(t, a.required("id")?, a.text("name"), group, a.text("color")))
                .map(|()| DONE)
        }
        "category_delete" => db.write(|t| categories::delete(t, a.required("id")?)).map(|()| DONE),
        "budget_save" => {
            let amount = if a.0["amountCents"].is_null() { a.amount("amount")? } else { a.cents("amountCents")? };
            db.write(|t| budgets::upsert(t, a.required("categoryId")?, amount, a.flag("rollover"))).map(|()| DONE)
        }
        "budget_delete" => db.write(|t| budgets::delete(t, a.required("categoryId")?)).map(|()| DONE),
        "goal_create" => {
            let new = goals::NewGoal {
                name: a.required("name")?,
                icon: a.text("icon").unwrap_or("target"),
                color: a.text("color").unwrap_or("#10b981"),
                target_cents: a.amount("target")?,
                target_date: a.text("targetDate"),
                linked_account_id: a.text("linkedAccountId"),
                initial_cents: a.money("initial")?.unwrap_or(0).abs(),
            };
            db.write(|t| goals::create(t, &new, &today())).map(|_| DONE)
        }
        "goal_contribute" => {
            let amount = a.amount("amount")?;
            let amount = if a.flag("withdraw") { -amount } else { amount };
            db.write(|t| goals::contribute(t, a.required("goalId")?, amount, None, &today())).map(|()| DONE)
        }
        "goal_archive" => db.write(|t| goals::set_status(t, a.required("id")?, GoalStatus::Archived)).map(|()| DONE),
        "goal_delete" => db.write(|t| goals::delete(t, a.required("id")?)).map(|()| DONE),
        "expected_income_set" => {
            let income = a.money("income")?.unwrap_or(0).abs();
            db.write(|t| settings::set(t, settings::EXPECTED_INCOME, &income)).map(|()| DONE)
        }

        // ---- accounts and banks
        "account_create" => {
            let kind = a.choice("type", AccountType::parse, AccountType::Bank)?;
            let balance = a.money("balance")?.unwrap_or(0);
            db.write(|t| accounts::create_manual(t, a.required("name")?, kind, balance)).map(|_| DONE)
        }
        "account_rename" => {
            db.write(|t| accounts::rename(t, a.required("id")?, a.text("name").unwrap_or(""))).map(|()| DONE)
        }
        "account_set_hidden" => {
            db.write(|t| accounts::set_hidden(t, a.required("id")?, a.flag("hidden"))).map(|()| DONE)
        }
        "connection_rename" => {
            let name = a.text("name").unwrap_or("");
            db.write(|t| accounts::rename_connection(t, a.required("id")?, name)).map(|()| DONE)
        }
        "connection_remove" => {
            let id = a.required("id")?;
            // Revoking the consent is best effort: it may already be gone on the other side.
            let revoked = app.remove_connection(id)?;
            done(if revoked {
                "Banco desconectado"
            } else {
                "Dados removidos daqui. Se quiser, revogue o consentimento também no aplicativo do banco."
            })
        }
        "sync" => {
            let only = a.text("connectionId").map(|id| vec![id.to_owned()]);
            let trigger = if a.flag("connected") { Trigger::Connect } else { Trigger::Manual };
            sync_message(&app.sync(trigger, only.as_deref())?)
        }
        "bank_catalog" => {
            let banks = app.with_bank(|client, sandbox| client.connectors(sandbox))?;
            let limited = banks.iter().all(|b| b.is_sandbox || is_aggregator(&b.name));
            let connected: Vec<i64> = db.read(accounts::connections)?.iter().map(|c| c.connector_id).collect();
            Ok(json!({ "groups": group_banks(banks), "connected": connected, "limited": limited }))
        }
        "connect_token" => {
            app.with_bank(|client, _| reply(client.connect_token(a.text("itemId"), a.flag("aggregator"))?))
        }

        // ---- settings
        "bank_configure" => {
            app.set_bank(Some(BankConfig { access: access(&a)?, include_sandbox: a.flag("includeSandbox") }))?;
            done("Open Finance configurado")
        }
        "bank_clear" => app.set_bank(None).map(|()| DONE),
        "assistant_configure" => {
            app.set_assistant(&match a.required("provider")? {
                "claudeCode" => AssistantConfig::ClaudeCode,
                "api" => AssistantConfig::Api { key: a.text("key").unwrap_or("").to_owned() },
                _ => AssistantConfig::Off,
            })?;
            done("Assistente configurado")
        }
        "backup_schedule" => {
            let number = |name| a.text(name).and_then(|t| t.parse().ok());
            app.set_schedule(Schedule {
                folder: a.text("folder").map(String::from),
                every_days: number("everyDays").unwrap_or(1),
                keep: number("keep").unwrap_or(10),
            })?;
            done("Backup automático configurado")
        }
        "backup_now" => {
            app.backup_now()?;
            done("Backup criado e conferido")
        }
        "backup_inspect" => {
            let (source, _) = app.open_backup(Path::new(a.required("path")?), a.text("key"))?;
            summary(&source)
        }
        "backup_restore" => {
            app.restore(Path::new(a.required("path")?), a.text("key"), a.flag("replace"))?;
            done("Dados restaurados")
        }
        "web_database_inspect" => summary(&backup::open_web_database(Path::new(a.required("path")?))?),
        "web_database_import" => {
            app.import_web_database(Path::new(a.required("path")?), a.flag("replace"))?;
            done("Dados importados")
        }
        "recovery_key" => reply(app.recovery_key()),
        "recovery_kit_save" => {
            crate::vault::write_atomically(Path::new(a.required("path")?), recovery_kit(app).as_bytes())?;
            done("Kit salvo. Guarde-o fora deste computador e longe dos backups.")
        }
        "demo_seed" => db.write(|t| demo::seed(t, &today())).map(|()| DONE),
        "demo_clear" => db.write(|t| demo::clear(t)).map(|()| DONE),
        _ => invalid("Comando desconhecido."),
    }
}

fn ids(conn: &Connection, a: &Args) -> Result<Option<Vec<String>>> {
    Ok(scope::resolve(conn, a.text("scope").unwrap_or("all"))?.account_ids)
}

/// What surrounds every screen: scope switcher, review badge, warnings.
fn shell(app: &App, a: &Args) -> Result<Value> {
    let status = app.backup_status();
    let bank = app.bank_config();
    let assistant = app.assistant_ready();
    let has_data = app.has_data()?;
    app.db.read(|c| {
        let scope = scope::resolve(c, a.text("scope").unwrap_or("all"))?;
        Ok(json!({
            "today": today(),
            "tree": scope::tree(c)?,
            "reviewCount": tx::count_needs_review(c, scope.account_ids.as_deref())?,
            "scope": scope,
            "lastSync": accounts::recent_sync_runs(c, 1)?.first(),
            "bankConfigured": bank.is_some(),
            "includeSandbox": bank.as_ref().is_some_and(|b| b.include_sandbox),
            "assistantReady": assistant,
            "hasData": has_data,
            "hasDemo": demo::exists(c)?,
            "backup": status,
        }))
    })
}

/// Category of subscriptions, totalled apart.
const SUBSCRIPTIONS: &str = "assinaturas";

fn recurring_screen(conn: &Connection, a: &Args) -> Result<Value> {
    let series = insights::recurring(conn, &today(), ids(conn, a)?.as_deref())?;
    let monthly = |only: Option<&str>| -> Cents {
        let bills = series.iter().filter(|s| {
            s.is_active && s.direction == Direction::Out && only.is_none_or(|id| s.category_id.as_deref() == Some(id))
        });
        -bills.map(|s| monthly_equivalent(s.cadence, s.average_amount_cents)).sum::<Cents>()
    };
    Ok(json!({
        "fixedMonthlyCents": monthly(None),
        "subscriptionsMonthlyCents": monthly(Some(SUBSCRIPTIONS)),
        "series": series,
        "categories": categories::list(conn)?,
    }))
}

fn list_transactions(conn: &Connection, a: &Args) -> Result<Value> {
    let review = a.flag("review");
    let month = a.month()?;
    let account_ids = intersect_accounts(ids(conn, a)?.as_deref(), a.text("accountId"));
    let page = tx::list(
        conn,
        &Filters {
            month: (!review).then_some(month.as_str()),
            account_ids: account_ids.as_deref(),
            category_id: a.text("categoryId"),
            search: a.text("search"),
            needs_review: review.then_some(true),
            direction: a.text("direction").and_then(Direction::parse),
            limit: 500,
            ..Filters::default()
        },
    )?;
    Ok(json!({ "page": page, "categories": categories::list(conn)? }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionCard {
    connection: BankConnection,
    brand: Branding,
    /// Needs the user to reconnect.
    broken: bool,
    aggregator: bool,
    accounts: Vec<Account>,
    net_cents: Cents,
}

fn accounts_screen(conn: &Connection) -> Result<Value> {
    let rows = accounts::list(conn, true)?;
    let net = |accounts: &[Account]| -> Cents {
        let counted = accounts.iter().filter(|a| !a.is_hidden && a.include_in_net_worth);
        counted.map(|a| if a.r#type == AccountType::Credit { -a.balance_cents } else { a.balance_cents }).sum()
    };
    let of = |connection: Option<&str>| -> Vec<Account> {
        rows.iter().map(|r| &r.account).filter(|a| a.connection_id.as_deref() == connection).cloned().collect()
    };
    let cards: Vec<ConnectionCard> = accounts::connections(conn)?
        .into_iter()
        .map(|c| {
            let accounts = of(Some(&c.id));
            ConnectionCard {
                brand: brand(&c),
                broken: BROKEN.contains(&c.status.as_str()),
                aggregator: is_aggregator(&c.connector_name),
                net_cents: net(&accounts),
                accounts,
                connection: c,
            }
        })
        .collect();
    let manual = of(None);
    Ok(json!({
        "connections": cards,
        "manualNetCents": net(&manual),
        "manual": manual,
        "netWorth": accounts::net_worth(conn, None)?,
        "runs": accounts::recent_sync_runs(conn, 5)?,
    }))
}

/// Never includes a secret: only whether it exists and how to recognize it.
fn settings_screen(app: &App) -> Result<Value> {
    let bank = app.bank_config();
    let (mode, hint) = match bank.as_ref().map(|b| &b.access) {
        None => (None, None),
        Some(Access::Direct { client_id, .. }) => {
            (Some("direct"), Some(format!("Client ID {}…", client_id.chars().take(8).collect::<String>())))
        }
        Some(Access::Gateway { url, .. }) => (Some("gateway"), Some(url.clone())),
    };
    let provider = match app.assistant_config() {
        AssistantConfig::ClaudeCode => "claudeCode",
        AssistantConfig::Api { .. } => "api",
        AssistantConfig::Off => "off",
    };
    let status = app.backup_status();
    let backups = status.schedule.folder.as_deref().map(|f| backup::list(Path::new(f))).unwrap_or_default();
    Ok(json!({
        "bank": { "mode": mode, "hint": hint, "includeSandbox": bank.is_some_and(|b| b.include_sandbox) },
        "assistant": { "provider": provider, "claudeCodeFound": ClaudeCode::find().is_some() },
        "backup": status,
        "backups": backups,
        "localBackups": backup::list(&app.local_backups()),
        "hasData": app.has_data()?,
        "mcpCommand": mcp_command(),
    }))
}

fn mcp_command() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    Some(format!("claude mcp add financas -- \"{}\" --mcp", exe.display()))
}

fn access(a: &Args) -> Result<Access> {
    Ok(if a.text("mode") == Some("gateway") {
        Access::Gateway { url: a.required("url")?.to_owned(), token: a.required("token")?.to_owned() }
    } else {
        Access::Direct {
            client_id: a.required("clientId")?.to_owned(),
            client_secret: a.required("clientSecret")?.to_owned(),
        }
    })
}

fn sync_message(report: &SyncReport) -> Result<Value> {
    use crate::models::SyncStatus;
    if report.status == SyncStatus::Error {
        return invalid(report.log.last().map_or("Falha na sincronização", String::as_str));
    }
    let attention =
        if report.status == SyncStatus::Partial { " · algumas conexões precisam de atenção" } else { "" };
    done(format!("+{} novas · {} atualizadas{attention}", report.transactions_created, report.transactions_updated))
}

/// What a backup holds, for the user to recognize before restoring.
fn summary(source: &Connection) -> Result<Value> {
    let counts: serde_json::Map<String, Value> =
        row_counts(source)?.into_iter().map(|(table, n)| (table.to_owned(), json!(n))).collect();
    let last: Option<String> = source.query_row("SELECT max(date) FROM transactions", [], |r| r.get(0))?;
    Ok(json!({ "counts": counts, "lastTransaction": last }))
}

fn recovery_kit(app: &App) -> String {
    format!(
        "FINANÇAS — KIT DE RECUPERAÇÃO\r\n\r\n\
         Chave de recuperação:\r\n{}\r\n\r\n\
         Esta chave abre qualquer backup deste perfil. Sem ela e sem este computador, ninguém\r\n\
         recupera os dados: nem nós.\r\n\r\n\
         Para restaurar em outro computador:\r\n\
         1. Instale o Finanças e abra Configurações > Backup.\r\n\
         2. Escolha \"Restaurar backup\" e o arquivo .orcabackup mais recente.\r\n\
         3. Digite a chave acima.\r\n\r\n\
         Guarde uma cópia impressa ou num gerenciador de senhas. Não a deixe na mesma pasta dos\r\n\
         backups: quem tiver os dois lê tudo.\r\n",
        app.recovery_key()
    )
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    fn profile() -> (tempfile::TempDir, App) {
        let dir = tempfile::tempdir().unwrap();
        let app = App::open(&dir.path().join("perfil")).unwrap();
        (dir, app)
    }

    fn ok(app: &App, name: &str, args: Value) -> Value {
        call(app, name, args).unwrap_or_else(|e| panic!("{name}: {e}"))
    }

    fn error(app: &App, name: &str, args: Value) -> String {
        call(app, name, args).expect_err(name).to_string()
    }

    const SCREENS: [&str; 11] = [
        "shell",
        "overview",
        "transactions",
        "budgets",
        "goals",
        "planning",
        "recurring",
        "rules",
        "reports",
        "accounts",
        "categories",
    ];

    #[test]
    fn every_screen_opens_empty_and_with_data() {
        let (_dir, app) = profile();
        for screen in SCREENS {
            ok(&app, screen, json!({}));
        }
        assert_eq!(ok(&app, "shell", json!({}))["hasData"], false);
        ok(&app, "demo_seed", json!({}));
        for screen in SCREENS {
            ok(&app, screen, json!({ "scope": "manual", "month": "2026-01" }));
        }
        let shell = ok(&app, "shell", json!({}));
        assert_eq!((&shell["hasData"], &shell["hasDemo"]), (&json!(true), &json!(true)));
        ok(&app, "settings", json!({}));
        assert!(error(&app, "nada", json!({})).contains("desconhecido"));
        assert!(error(&app, "overview", json!({ "month": "2026-13" })).contains("Mês"));
    }

    #[test]
    fn forms_send_text_and_money_is_converted_once() {
        let (_dir, app) = profile();
        ok(&app, "account_create", json!({ "name": "Carteira", "type": "CASH", "balance": "1.234,56" }));
        let account = ok(&app, "accounts", json!({}))["manual"][0].clone();
        assert_eq!(account["balanceCents"], 1_234_56);

        let form = json!({ "accountId": account["id"], "date": "2026-05-10", "description": "Feira", "direction": "out",
                           "amount": "30", "categoryId": "" });
        ok(&app, "transaction_create", form.clone());
        let list = |args| ok(&app, "transactions", args)["page"].clone();
        let row = list(json!({ "month": "2026-05" }))["rows"][0]["tx"].clone();
        assert_eq!((&row["amountCents"], &row["categoryId"]), (&json!(-30_00), &Value::Null));

        ok(&app, "transaction_set_category", json!({ "ids": [row["id"]], "categoryId": "mercado" }));
        assert_eq!(ok(&app, "rule_suggest", json!({ "id": row["id"] }))["pattern"], "feira");
        ok(&app, "budget_save", json!({ "categoryId": "mercado", "amount": "100,00", "rollover": "on" }));
        let budget = ok(&app, "budgets", json!({ "month": "2026-05" }))["budgets"][0].clone();
        assert_eq!((&budget["spentCents"], &budget["budget"]["rollover"]), (&json!(30_00), &json!(true)));

        let mut bad = form;
        bad["amount"] = json!("trinta");
        assert!(error(&app, "transaction_create", bad).contains("trinta"));
        assert!(error(&app, "goal_create", json!({ "name": "x" })).contains("valor"));
    }

    #[test]
    fn moves_to_another_computer_with_the_recovery_key() {
        let (dir, app) = profile();
        ok(&app, "demo_seed", json!({}));
        let folder = dir.path().join("pendrive");
        assert!(error(&app, "backup_now", json!({})).contains("pasta"));
        std::fs::create_dir(&folder).unwrap();
        ok(&app, "backup_schedule", json!({ "folder": folder, "everyDays": "7", "keep": "3" }));
        app.run_schedule().unwrap();
        let settings = ok(&app, "settings", json!({}));
        assert_eq!(settings["backups"].as_array().unwrap().len(), 1);
        assert!(settings["backup"]["lastError"].is_null());
        let path = settings["backups"][0]["path"].clone();
        let key = ok(&app, "recovery_key", json!({}));

        let other = App::open(&dir.path().join("outro")).unwrap();
        assert!(error(&other, "backup_inspect", json!({ "path": path })).contains("Chave incorreta"));
        let found = ok(&other, "backup_inspect", json!({ "path": path, "key": key }));
        assert_eq!(found["counts"]["accounts"], 3);
        ok(&other, "backup_restore", json!({ "path": path, "key": key }));
        // The kit already printed keeps working for backups made on the new computer.
        assert_eq!(ok(&other, "recovery_key", json!({})), key);
        assert_eq!(ok(&other, "overview", json!({})), ok(&app, "overview", json!({})));

        // Existing data is only replaced when confirmed, and is copied first.
        assert!(error(&other, "backup_restore", json!({ "path": path })).contains("Confirme"));
        ok(&other, "backup_restore", json!({ "path": path, "replace": true }));
        assert_eq!(ok(&other, "settings", json!({}))["localBackups"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn a_missing_drive_is_reported_on_the_next_open() {
        let (dir, app) = profile();
        let folder = dir.path().join("pendrive");
        std::fs::create_dir(&folder).unwrap();
        ok(&app, "backup_schedule", json!({ "folder": folder }));
        ok(&app, "account_create", json!({ "name": "Carteira", "type": "CASH" }));
        std::fs::remove_dir(&folder).unwrap();
        app.run_schedule().unwrap();
        let status = ok(&app, "shell", json!({}))["backup"].clone();
        assert!(status["lastError"].as_str().unwrap().contains("não está disponível"), "{status}");
    }

    #[test]
    fn a_profile_without_its_keys_can_start_over_and_restore() {
        let (dir, app) = profile();
        ok(&app, "demo_seed", json!({}));
        app.safety_backup().unwrap();
        let (key, backup) = (ok(&app, "recovery_key", json!({})), backup::list(&app.local_backups()).remove(0).path);
        let drive = dir.path().join("pendrive");
        std::fs::create_dir(&drive).unwrap();
        ok(&app, "backup_schedule", json!({ "folder": drive }));
        drop(app);
        let folder = dir.path().join("perfil");
        // Windows reinstalled: nothing sealed by the old account opens any more.
        for sealed in ["keys.dpapi", "bank.dpapi", "assistant.dpapi"] {
            std::fs::write(folder.join(sealed), "de outra conta").unwrap();
        }
        assert!(App::open(&folder).is_err());
        std::fs::remove_file(folder.join("keys.dpapi")).unwrap();
        assert!(App::open(&folder).err().unwrap().to_string().contains("chave de recuperação"));
        let app = App::start_over(&folder).unwrap();
        ok(&app, "settings", json!({}));
        app.run_schedule().unwrap();
        assert_eq!(std::fs::read_dir(&drive).unwrap().count(), 0, "an empty profile is not worth a backup");
        ok(&app, "backup_restore", json!({ "path": backup, "key": key }));
        assert_eq!(ok(&app, "shell", json!({}))["hasData"], true);
        let kept = std::fs::read_dir(&folder).unwrap().flatten();
        assert!(kept.into_iter().any(|f| f.file_name().to_string_lossy().starts_with("inacessivel-")));
    }

    #[test]
    fn after_restoring_the_key_in_use_is_the_one_the_user_typed() {
        let (_old, first) = profile();
        ok(&first, "demo_seed", json!({}));
        first.safety_backup().unwrap();
        let (kit, path) = (ok(&first, "recovery_key", json!({})), backup::list(&first.local_backups()).remove(0).path);

        // New computer, tried out with sample data before restoring.
        let (_new, second) = profile();
        ok(&second, "demo_seed", json!({}));
        ok(&second, "backup_restore", json!({ "path": path, "key": kit, "replace": true }));
        assert_eq!(ok(&second, "recovery_key", json!({})), kit);
        let copy = backup::list(&second.local_backups()).remove(0).path;
        ok(&first, "backup_inspect", json!({ "path": copy, "key": kit }));
    }

    #[test]
    fn edited_categories_alone_are_already_data_to_protect() {
        let (_old, first) = profile();
        ok(&first, "demo_seed", json!({}));
        first.safety_backup().unwrap();
        let (kit, path) = (ok(&first, "recovery_key", json!({})), backup::list(&first.local_backups()).remove(0).path);
        let (_new, second) = profile();
        assert!(!second.has_data().unwrap());
        ok(&second, "category_update", json!({ "id": "mercado", "name": "Feira" }));
        let restore = json!({ "path": path, "key": kit });
        assert!(error(&second, "backup_restore", restore).contains("já tem dados"));
        assert!(second.db.read(crate::categories::customized).unwrap());
    }

    #[test]
    fn a_backup_in_progress_does_not_undo_a_new_schedule() {
        let (dir, app) = profile();
        let folders = ["d", "e"].map(|name| dir.path().join(name));
        folders.iter().for_each(|f| std::fs::create_dir(f).unwrap());
        ok(&app, "backup_schedule", json!({ "folder": folders[0] }));
        std::thread::scope(|threads| {
            // The backup waits for the database, held here while the folder changes.
            let backup = app.db.read(|_| {
                let backup = threads.spawn(|| app.backup_now());
                std::thread::sleep(std::time::Duration::from_millis(100));
                ok(&app, "backup_schedule", json!({ "folder": folders[1] }));
                Ok(backup)
            });
            backup.unwrap().join().unwrap().unwrap();
        });
        let status = app.backup_status();
        assert_eq!(status.schedule.folder.as_deref(), folders[1].to_str());
        assert!(status.last_success_at.is_some());
    }

    #[test]
    fn clearing_the_sample_keeps_what_the_user_added_to_it() {
        let (_dir, app) = profile();
        ok(&app, "demo_seed", json!({}));
        let count = |table: &str| {
            let sql = format!("SELECT count(*) FROM {table}");
            app.db.read(|c| Ok(c.query_row(&sql, [], |r| r.get::<_, i64>(0))?)).unwrap()
        };
        let entry = json!({ "accountId": "demo-checking", "date": "2026-05-10", "description": "Real", "amount": "10", "direction": "out" });
        ok(&app, "transaction_create", entry);
        ok(&app, "demo_clear", json!({}));
        assert_eq!((count("accounts"), count("transactions"), count("goals")), (1, 1, 0));
        ok(&app, "demo_seed", json!({}));
        assert_eq!(count("accounts"), 3);
    }

    #[test]
    fn unreadable_credentials_do_not_lock_the_data() {
        let (dir, app) = profile();
        drop(app);
        let folder = dir.path().join("perfil");
        for sealed in ["bank.dpapi", "assistant.dpapi"] {
            std::fs::write(folder.join(sealed), "de outra conta").unwrap();
        }
        let app = App::open(&folder).unwrap();
        assert_eq!(ok(&app, "shell", json!({}))["bankConfigured"], false);
    }

    #[test]
    fn secrets_are_sealed_and_never_returned() {
        let (dir, app) = profile();
        ok(&app, "assistant_configure", json!({ "provider": "api", "key": "sk-ant-segredo" }));
        let settings = ok(&app, "settings", json!({})).to_string();
        assert!(settings.contains("\"provider\":\"api\"") && !settings.contains("segredo"));
        for file in std::fs::read_dir(dir.path().join("perfil")).unwrap().flatten() {
            let bytes = std::fs::read(file.path()).unwrap_or_default();
            assert!(!bytes.windows(7).any(|w| w == b"segredo"), "{:?}", file.file_name());
        }
        assert!(error(&app, "sync", json!({})).contains("Configure"));
        assert!(
            error(&app, "bank_configure", json!({ "mode": "gateway", "url": "http://x.com", "token": "t" }))
                .contains("https")
        );
    }

    #[test]
    fn statements_go_through_files() {
        let (dir, app) = profile();
        ok(&app, "account_create", json!({ "name": "Conta" }));
        let account = ok(&app, "accounts", json!({}))["manual"][0]["id"].clone();
        let file = dir.path().join("extrato.csv");
        std::fs::write(&file, "data;descricao;valor\n01/05/2026;Mercado;-10,00\n").unwrap();
        let done = ok(&app, "statement_import", json!({ "accountId": account, "path": file }));
        assert_eq!(done["message"], "1 importados, 0 já existentes.");
        let out = dir.path().join("saida.csv");
        ok(&app, "statement_export", json!({ "accountId": account, "path": out }));
        assert!(std::fs::read_to_string(out).unwrap().contains("Mercado"));
    }
}
