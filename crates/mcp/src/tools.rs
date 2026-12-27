//! Tools shaped by the task (overview, budgets, goals) instead of SQL: fewer calls, small answers
//! and no way to corrupt the data. Reads and writes are annotated so the client can approve the
//! first and gate the second. Money comes in as reais and leaves formatted.

use finance_app::clock::today;
use finance_app::error::{Result, invalid};
use finance_app::insights::{self, CategorySpending};
use finance_app::models::{AccountType, Trigger};
use finance_app::rules::NewRule;
use finance_app::scope::{AccountScope, TreeAccount};
use finance_app::transactions::{self as tx, Filters};
use finance_app::{App, accounts, budgets, categories, goals, rules, scope, validate};
use finance_core::budgets::BudgetHealth;
use finance_core::dates::month_of;
use finance_core::money::{Cents, format_brl, round_half_up, to_cents};
use finance_core::rules::{Direction, MatchType};
use rusqlite::Connection;
use serde_json::{Map, Value, json};

/// Formats a `*Cents` field of a screen, used to compare both.
#[cfg(test)]
pub fn brl(cents: &Value) -> String {
    format_brl(cents.as_i64().unwrap())
}

fn percent(ratio: f64) -> String {
    format!("{}%", round_half_up(ratio * 100.0))
}

fn month_schema() -> Value {
    json!({ "type": "string", "pattern": r"^\d{4}-\d{2}$", "description": "Mês no formato YYYY-MM. Padrão: mês atual." })
}

fn date_schema(description: &str) -> Value {
    json!({ "type": "string", "pattern": r"^\d{4}-\d{2}-\d{2}$", "description": description })
}

fn scope_schema() -> Value {
    json!({ "type": "string", "description": "Quais contas considerar: 'all' (padrão, consolidado), 'conn:<connectionId>' (uma instituição), 'acc:<accountId>' (uma conta) ou 'manual'. As chaves estão em list_accounts." })
}

fn ids_schema(max: u32) -> Value {
    json!({ "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": max })
}

fn text(description: &str) -> Value {
    json!({ "type": "string", "description": description })
}

enum Access {
    Read,
    Write,
    /// A write that can be repeated without further effect.
    Set,
    Network,
}

fn definition(
    name: &str,
    access: Access,
    title: &str,
    description: &str,
    properties: Value,
    required: &[&str],
) -> Value {
    let (read, idempotent, open) = match access {
        Access::Read => (true, true, false),
        Access::Write => (false, false, false),
        Access::Set => (false, true, false),
        Access::Network => (false, true, true),
    };
    json!({
        "name": name,
        "title": title,
        "description": description,
        "inputSchema": { "type": "object", "properties": properties, "required": required, "additionalProperties": false },
        "annotations": { "readOnlyHint": read, "destructiveHint": false, "idempotentHint": idempotent, "openWorldHint": open },
    })
}

#[rustfmt::skip]
pub fn definitions() -> Vec<Value> {
    use Access::{Network, Read, Set, Write};
    let month = month_schema;
    let scope = scope_schema;
    vec![
        definition("get_financial_overview", Read, "Visão geral do mês",
            "Resumo do mês: receitas, despesas, investido, taxa de poupança, patrimônio líquido, 'seguro para gastar', análise 50/30/20 com insights, orçamentos e metas em risco, e quantas transações aguardam revisão. Ponto de partida de qualquer análise.",
            json!({ "month": month(), "scope": scope() }), &[]),
        definition("query_transactions", Read, "Buscar transações",
            "Lista transações com filtros. Valores negativos = saídas. Use para investigar um gasto, achar padrões ou revisar lançamentos. Máximo 200 por chamada.",
            json!({
                "month": month(), "from": date_schema("Data inicial YYYY-MM-DD (ignora month)"), "to": date_schema("Data final YYYY-MM-DD"),
                "search": text("Texto na descrição/estabelecimento/notas"), "categoryId": text("Id da categoria (veja list_categories)"),
                "accountId": text("Id da conta"), "scope": scope(),
                "needsReview": { "type": "boolean", "description": "true = só a caixa de revisão" },
                "direction": { "type": "string", "enum": ["in", "out"] },
                "limit": { "type": "integer", "minimum": 1, "maximum": 200, "default": 50 },
            }), &[]),
        definition("spending_by_category", Read, "Gastos por categoria",
            "Gasto líquido por categoria no mês (estornos já descontados), com participação e comparação com o mês anterior. Aceita escopo (uma instituição/conta).",
            json!({ "month": month(), "scope": scope() }), &[]),
        definition("cashflow_history", Read, "Histórico de fluxo de caixa",
            "Receitas, despesas, investido e taxa de poupança mês a mês.",
            json!({ "months": { "type": "integer", "minimum": 1, "maximum": 24, "default": 6 }, "endMonth": month(), "scope": scope() }), &[]),
        definition("get_budgets", Read, "Orçamentos",
            "Status de cada orçamento no mês (gasto, limite com rollover, projeção, valor diário disponível) e sugestões de novos orçamentos a partir do histórico.",
            json!({ "month": month() }), &[]),
        definition("get_goals", Read, "Metas",
            "Metas de economia com progresso, aporte mensal necessário, ritmo atual e previsão de conclusão.", json!({}), &[]),
        definition("detect_recurring", Read, "Recorrências",
            "Assinaturas, contas fixas e rendas recorrentes detectadas no histórico, com próxima data prevista. Útil para achar assinaturas esquecidas e calcular custo fixo.",
            json!({ "includeInactive": { "type": "boolean", "default": false }, "scope": scope() }), &[]),
        definition("list_categories", Read, "Categorias", "Taxonomia de categorias (id, nome, tipo, grupo 50/30/20).", json!({}), &[]),
        definition("list_accounts", Read, "Contas e instituições",
            "Instituições conectadas e suas contas (bancárias, cartões, investimentos, manuais) com saldos, movimento do mês e patrimônio líquido. Traz as chaves de escopo (scope) aceitas pelas outras tools para analisar uma instituição ou conta isolada.",
            json!({}), &[]),
        definition("list_rules", Read, "Regras", "Regras de categorização existentes.", json!({}), &[]),
        definition("categorize_transactions", Set, "Recategorizar transações",
            "Define a categoria de uma ou mais transações (marca como escolha do usuário e tira da caixa de revisão). Confirme com o usuário antes.",
            json!({ "ids": ids_schema(200), "categoryId": text("Id da categoria") }), &["ids", "categoryId"]),
        definition("mark_reviewed", Set, "Marcar como revisadas",
            "Remove transações da caixa de revisão sem alterar a categoria.", json!({ "ids": ids_schema(500) }), &["ids"]),
        definition("create_rule", Write, "Criar regra",
            "Cria uma regra de categorização e (por padrão) aplica às transações existentes — nunca sobrescreve escolhas manuais. Se `pattern` for omitido e `fromTransactionId` informado, o padrão é sugerido a partir da transação. Confirme com o usuário antes.",
            json!({
                "name": text("Nome da regra"), "pattern": text("Texto procurado na descrição"), "fromTransactionId": text("Transação de origem"),
                "matchType": { "type": "string", "enum": ["contains", "equals", "starts_with", "regex"], "default": "contains" },
                "direction": { "type": "string", "enum": ["any", "in", "out"], "description": "Padrão: direção da transação de origem, ou 'any'" },
                "setCategoryId": text("Categoria aplicada"), "setDescription": text("Nova descrição"),
                "hideFromReports": { "type": "boolean" }, "applyToExisting": { "type": "boolean", "default": true },
            }), &["name"]),
        definition("set_budget", Set, "Definir orçamento",
            "Cria ou atualiza o limite mensal de uma categoria de despesa. Valor em reais. Confirme com o usuário antes.",
            json!({
                "categoryId": text("Id da categoria"),
                "monthlyLimit": { "type": "number", "exclusiveMinimum": 0, "description": "Limite em reais, ex.: 850.00" },
                "rollover": { "type": "boolean", "description": "Acumular sobra e estouro. Omitido: mantém como está (novo orçamento: não)" },
            }), &["categoryId", "monthlyLimit"]),
        definition("create_goal", Write, "Criar meta",
            "Cria uma meta de economia. Valores em reais. Confirme com o usuário antes.",
            json!({
                "name": text("Nome da meta"), "target": { "type": "number", "exclusiveMinimum": 0 }, "targetDate": date_schema("Prazo YYYY-MM-DD"),
                "alreadySaved": { "type": "number", "minimum": 0, "default": 0 },
                "icon": { "type": "string", "enum": ["target", "shield", "plane", "house", "car", "graduation-cap", "laptop", "gift"], "default": "target" },
            }), &["name", "target"]),
        definition("add_goal_contribution", Write, "Registrar aporte",
            "Registra um aporte (positivo) ou retirada (negativo) em reais numa meta. Confirme com o usuário antes.",
            json!({ "goalId": text("Id da meta"), "amount": { "type": "number", "description": "Em reais, diferente de zero" }, "date": date_schema("Padrão: hoje") }), &["goalId", "amount"]),
        definition("sync_bank_data", Network, "Sincronizar bancos",
            "Busca dados novos de todas as conexões Open Finance. Faz chamadas de rede; pode levar alguns segundos.", json!({}), &[]),
    ]
}

fn find(name: &str) -> Option<Value> {
    definitions().into_iter().find(|d| d["name"] == name)
}

pub fn exists(name: &str) -> bool {
    find(name).is_some()
}

/// Arguments already checked against the tool's own schema.
struct Args<'a>(&'a Map<String, Value>);

impl Args<'_> {
    fn text(&self, name: &str) -> Option<&str> {
        self.0.get(name)?.as_str()
    }
    fn need(&self, name: &str) -> &str {
        self.text(name).unwrap_or("")
    }
    fn flag(&self, name: &str, default: bool) -> bool {
        self.0.get(name).and_then(Value::as_bool).unwrap_or(default)
    }
    fn count(&self, name: &str, default: i64) -> i64 {
        self.0.get(name).and_then(Value::as_i64).unwrap_or(default)
    }
    fn reais(&self, name: &str) -> Result<Cents> {
        let cents = to_cents(self.0.get(name).and_then(Value::as_f64).unwrap_or(0.0));
        cents.map_or_else(|| invalid(format!("{name}: valor fora do limite.")), Ok)
    }
    fn ids(&self) -> Vec<String> {
        let items = self.0.get("ids").and_then(Value::as_array);
        items.into_iter().flatten().filter_map(|v| v.as_str().map(String::from)).collect()
    }
    fn month(&self, name: &str) -> Result<String> {
        match self.text(name) {
            Some(month) => validate::month(month).map(String::from),
            None => Ok(month_of(&today()).to_owned()),
        }
    }
    fn scope(&self, conn: &Connection) -> Result<AccountScope> {
        scope::resolve(conn, self.text("scope").unwrap_or("all"))
    }
}

/// The parts of JSON Schema the definitions use; a wrong call gets an answer the model can act on.
fn check(schema: &Value, args: &Map<String, Value>) -> Result<()> {
    for name in schema["required"].as_array().into_iter().flatten().filter_map(Value::as_str) {
        if !args.contains_key(name) {
            return invalid(format!("Falta o argumento {name}."));
        }
    }
    for (name, value) in args {
        let Some(property) = schema["properties"].get(name) else {
            return invalid(format!("Argumento desconhecido: {name}."));
        };
        let typed = match property["type"].as_str() {
            Some("string") => value.is_string(),
            Some("boolean") => value.is_boolean(),
            Some("integer") => value.is_i64(),
            Some("number") => value.is_number(),
            Some("array") => value.as_array().is_some_and(|a| a.iter().all(Value::is_string)),
            _ => false,
        };
        let limit = |key: &str| property[key].as_f64();
        let size = value.as_f64().or_else(|| value.as_array().map(|a| a.len() as f64));
        let in_range = size.is_none_or(|n| {
            limit("minimum").or(limit("minItems")).is_none_or(|min| n >= min)
                && limit("maximum").or(limit("maxItems")).is_none_or(|max| n <= max)
                && limit("exclusiveMinimum").is_none_or(|min| n > min)
        });
        let allowed = property["enum"].as_array().is_none_or(|options| options.contains(value));
        if !(typed && in_range && allowed) {
            return invalid(format!("Valor inválido em {name}. Esperado: {property}"));
        }
    }
    Ok(())
}

pub fn call(app: &App, name: &str, arguments: &Value) -> Result<Value> {
    let empty = Map::new();
    let args = match arguments {
        Value::Null => &empty,
        Value::Object(args) => args,
        _ => return invalid("Os argumentos precisam ser um objeto."),
    };
    let Some(definition) = find(name) else { return invalid("Ferramenta desconhecida.") };
    check(&definition["inputSchema"], args)?;
    let a = Args(args);
    let db = &app.db;
    match name {
        "get_financial_overview" => db.read(|c| overview(c, &a)),
        "query_transactions" => db.read(|c| transactions(c, &a)),
        "spending_by_category" => db.read(|c| {
            let ids = a.scope(c)?.account_ids;
            let rows = insights::category_breakdown(c, &a.month("month")?, ids.as_deref())?;
            Ok(rows.iter().map(category_spending).collect())
        }),
        "cashflow_history" => db.read(|c| {
            let ids = a.scope(c)?.account_ids;
            let months = i32::try_from(a.count("months", 6)).unwrap_or(6);
            let series = insights::cashflow_series(c, &a.month("endMonth")?, months, ids.as_deref())?;
            Ok(series
                .iter()
                .map(|m| {
                    json!({
                        "month": m.month,
                        "income": format_brl(m.summary.income_cents),
                        "expenses": format_brl(m.summary.expense_cents),
                        "invested": format_brl(m.summary.invested_cents),
                        "net": format_brl(m.summary.net_cents),
                        "savingsRate": m.summary.savings_rate.map(percent),
                    })
                })
                .collect())
        }),
        "get_budgets" => db.read(|c| budgets_of(c, &a.month("month")?)),
        "get_goals" => db.read(|c| {
            let goals = goals::list(c, false, &today())?;
            Ok(goals
                .iter()
                .map(|g| {
                    json!({
                        "id": g.goal.id,
                        "name": g.goal.name,
                        "saved": format_brl(g.saved_cents),
                        "target": format_brl(g.goal.target_cents),
                        "progress": percent(g.progress.progress_ratio),
                        "targetDate": g.goal.target_date,
                        "health": g.progress.health,
                        "requiredMonthly": g.progress.required_monthly_cents.map(format_brl),
                        "currentPace": format_brl(g.progress.average_monthly_cents),
                        "projectedCompletion": g.progress.projected_month,
                        "linkedAccount": g.linked_account_name,
                    })
                })
                .collect())
        }),
        "detect_recurring" => db.read(|c| {
            let ids = a.scope(c)?.account_ids;
            let inactive = a.flag("includeInactive", false);
            Ok(insights::recurring(c, &today(), ids.as_deref())?
                .iter()
                .filter(|s| inactive || s.is_active)
                .map(|s| {
                    json!({
                        "label": s.label,
                        "direction": s.direction,
                        "cadence": s.cadence,
                        "averageAmount": format_brl(s.average_amount_cents),
                        "nextDate": s.next_date,
                        "lastDate": s.last_date,
                        "occurrences": s.occurrences,
                        "confidence": s.confidence,
                        "active": s.is_active,
                        "categoryId": s.category_id,
                    })
                })
                .collect())
        }),
        "list_categories" => db.read(|c| {
            let categories = categories::list(c)?;
            Ok(categories
                .iter()
                .map(|c| json!({ "id": c.id, "name": c.name, "kind": c.kind, "group": c.group }))
                .collect())
        }),
        "list_accounts" => db.read(accounts_of),
        "list_rules" => db.read(|c| {
            Ok(rules::list(c)?
                .iter()
                .map(|v| {
                    let r = &v.rule;
                    json!({
                        "id": r.id,
                        "name": r.name,
                        "when": format!("{} \"{}\"", r.match_type, r.pattern),
                        "minAmount": r.min_amount_cents.map(format_brl),
                        "maxAmount": r.max_amount_cents.map(format_brl),
                        "direction": r.direction,
                        "category": v.category_name,
                        "rename": r.set_description,
                        "hide": r.set_excluded,
                        "enabled": r.enabled,
                        "timesApplied": r.times_applied,
                    })
                })
                .collect())
        }),
        "categorize_transactions" => {
            let changed = db.write(|t| tx::set_category(t, &a.ids(), a.need("categoryId")))?;
            Ok(json!({ "changed": changed }))
        }
        "mark_reviewed" => Ok(json!({ "changed": db.write(|t| tx::mark_reviewed(t, &a.ids()))? })),
        "create_rule" => db.write(|t| create_rule(t, &a)),
        "set_budget" => {
            let (category, limit) = (a.need("categoryId"), a.reais("monthlyLimit")?);
            let rollover = db.write(|t| {
                let rollover = a.flag("rollover", budgets::rolls_over(t, category)?);
                budgets::upsert(t, category, limit, rollover)?;
                Ok(rollover)
            })?;
            Ok(json!({ "categoryId": category, "monthlyLimit": format_brl(limit), "rollover": rollover }))
        }
        "create_goal" => {
            let new = goals::NewGoal {
                name: a.need("name"),
                icon: a.text("icon").unwrap_or("target"),
                color: "#10b981",
                target_cents: a.reais("target")?,
                target_date: a.text("targetDate"),
                linked_account_id: None,
                initial_cents: a.reais("alreadySaved")?,
            };
            Ok(json!({ "id": db.write(|t| goals::create(t, &new, &today()))? }))
        }
        "add_goal_contribution" => {
            let date = a.text("date").map_or_else(today, String::from);
            db.write(|t| goals::contribute(t, a.need("goalId"), a.reais("amount")?, None, &date))?;
            Ok(json!({ "ok": true }))
        }
        "sync_bank_data" => {
            let report = app.sync(Trigger::Mcp, None)?;
            serde_json::to_value(report).or_else(|_| invalid("Falha ao preparar a resposta."))
        }
        _ => invalid("Ferramenta desconhecida."),
    }
}

fn category_spending(c: &CategorySpending) -> Value {
    let change =
        (c.previous_cents != 0).then(|| percent((c.spent_cents - c.previous_cents) as f64 / c.previous_cents as f64));
    json!({
        "categoryId": c.category_id,
        "category": c.name,
        "group": c.group,
        "spent": format_brl(c.spent_cents),
        "share": percent(c.share),
        "previousMonth": format_brl(c.previous_cents),
        "change": change,
    })
}

fn overview(conn: &Connection, a: &Args<'_>) -> Result<Value> {
    let scope = a.scope(conn)?;
    let d = insights::dashboard(conn, &a.month("month")?, &today(), scope.account_ids.as_deref())?;
    let note = scope.account_ids.is_some().then_some(
        "receitas/despesas/categorias/patrimônio são desta seleção; safeToSpend, 50/30/20, orçamentos e metas são sempre consolidados",
    );
    let by_account: Vec<Value> = d
        .accounts
        .iter()
        .map(|f| {
            json!({
                "account": f.row.account.label(),
                "institution": f.brand.as_ref().map_or("manual", |b| b.label.as_str()),
                "income": format_brl(f.summary.income_cents),
                "expenses": format_brl(f.summary.expense_cents),
            })
        })
        .collect();
    let split = |l: &finance_core::planner::SplitLine| {
        json!({
            "group": l.group,
            "actual": percent(l.actual_ratio),
            "target": percent(l.target_ratio),
            "amount": format_brl(l.actual_cents),
        })
    };
    Ok(json!({
        "month": d.month,
        "scope": { "key": scope.key, "label": scope.label, "note": note },
        "byAccount": by_account,
        "income": format_brl(d.summary.income_cents),
        "expenses": format_brl(d.summary.expense_cents),
        "invested": format_brl(d.summary.invested_cents),
        "net": format_brl(d.summary.net_cents),
        "savingsRate": d.summary.savings_rate.map(percent),
        "netWorth": net_worth(&d.net_worth),
        "safeToSpend": {
            "value": format_brl(d.planning.safe.safe_to_spend_cents),
            "breakdown": d.planning.safe.breakdown.iter().map(|b| format!("{}: {}", b.label, format_brl(b.cents))).collect::<Vec<_>>(),
        },
        "split503020": d.planning.split.lines.iter().map(split).collect::<Vec<_>>(),
        "insights": d.planning.split.insights,
        "topCategories": d.categories.iter().take(5).map(category_spending).collect::<Vec<_>>(),
        "budgetsAtRisk": d.budgets.iter().filter(|b| b.status.health != BudgetHealth::Ok).map(budget).collect::<Vec<_>>(),
        "goals": d.goals.iter().map(|g| json!({
            "name": g.goal.name,
            "progress": percent(g.progress.progress_ratio),
            "health": g.progress.health,
            "requiredMonthly": g.progress.required_monthly_cents.map(format_brl),
        })).collect::<Vec<_>>(),
        "transactionsAwaitingReview": d.review_count,
    }))
}

fn net_worth(n: &accounts::NetWorth) -> Value {
    json!({
        "assets": format_brl(n.assets_cents),
        "creditCardDebt": format_brl(n.liabilities_cents),
        "net": format_brl(n.net_worth_cents),
    })
}

fn budget(b: &budgets::BudgetView) -> Value {
    json!({
        "categoryId": b.category.id,
        "category": b.category.name,
        "health": b.status.health,
        "spent": format_brl(b.spent_cents),
        "available": format_brl(b.status.available_cents),
        "carryover": b.budget.rollover.then(|| format_brl(b.carryover_cents)),
        "remaining": format_brl(b.status.remaining_cents),
        "projectedEndOfMonth": format_brl(b.status.projected_cents),
        "dailyAllowance": format_brl(b.status.daily_allowance_cents),
    })
}

fn budgets_of(conn: &Connection, month: &str) -> Result<Value> {
    let suggestions: Vec<Value> = budgets::suggestions(conn, month)?
        .iter()
        .map(|s| {
            json!({
                "categoryId": s.category.id,
                "category": s.category.name,
                "suggested": format_brl(s.suggested_cents),
                "last3Months": s.history.iter().map(|c| format_brl(*c)).collect::<Vec<_>>(),
            })
        })
        .collect();
    let budgets: Vec<Value> = budgets::list(conn, month, &today())?.iter().map(budget).collect();
    Ok(json!({ "budgets": budgets, "suggestions": suggestions }))
}

fn transactions(conn: &Connection, a: &Args<'_>) -> Result<Value> {
    let ids = finance_core::scope::intersect_accounts(a.scope(conn)?.account_ids.as_deref(), a.text("accountId"));
    let (from, to) = (a.text("from").map(validate::date).transpose()?, a.text("to").map(validate::date).transpose()?);
    let month = a.text("month").filter(|_| from.is_none() && to.is_none()).map(validate::month).transpose()?;
    let page = tx::list(
        conn,
        &Filters {
            month,
            from,
            to,
            account_ids: ids.as_deref(),
            category_id: a.text("categoryId"),
            search: a.text("search"),
            needs_review: a.0.get("needsReview").and_then(Value::as_bool),
            direction: a.text("direction").and_then(Direction::parse),
            limit: usize::try_from(a.count("limit", 50)).unwrap_or(50),
        },
    )?;
    let rows: Vec<Value> = page
        .rows
        .iter()
        .map(|r| {
            let t = &r.tx;
            json!({
                "id": t.id,
                "date": t.date,
                "description": t.description,
                "raw": t.description_raw.as_ref().filter(|raw| **raw != t.description),
                "amount": format_brl(t.amount_cents),
                "amountCents": t.amount_cents,
                "category": r.category.as_ref().map(|c| &c.id),
                "categorySource": t.category_source,
                "account": r.account_name,
                "institution": r.institution.as_ref().map_or("manual", |i| i.name.as_str()),
                "needsReview": t.needs_review,
                "excluded": t.is_excluded,
                "installment": t.installment_number.zip(t.total_installments).map(|(n, of)| format!("{n}/{of}")),
            })
        })
        .collect();
    Ok(json!({ "total": page.total, "returned": rows.len(), "transactions": rows }))
}

fn accounts_of(conn: &Connection) -> Result<Value> {
    let tree = scope::tree(conn)?;
    let flows = insights::account_breakdown(conn, month_of(&today()), None)?;
    let account = |a: &TreeAccount| {
        let flow = flows.iter().find(|f| f.row.account.id == a.id).map(|f| &f.summary);
        json!({
            "id": a.id,
            "scope": a.key,
            "name": a.label,
            "type": a.r#type,
            "balance": format_brl(if a.r#type == AccountType::Credit { -a.balance_cents } else { a.balance_cents }),
            "monthIncome": format_brl(flow.map_or(0, |s| s.income_cents)),
            "monthExpenses": format_brl(flow.map_or(0, |s| s.expense_cents)),
        })
    };
    let institutions: Vec<Value> = tree
        .institutions
        .iter()
        .map(|i| {
            json!({
                "connectionId": i.connection.id,
                "scope": i.key,
                "name": i.brand.label,
                "via": i.brand.via,
                "status": i.connection.status,
                "sandbox": i.connection.is_sandbox,
                "accounts": i.accounts.iter().map(account).collect::<Vec<_>>(),
            })
        })
        .collect();
    Ok(json!({
        "netWorth": net_worth(&accounts::net_worth(conn, None)?),
        "institutions": institutions,
        "manualAccounts": { "scope": "manual", "accounts": tree.manual.iter().map(account).collect::<Vec<_>>() },
        "hiddenAccounts": accounts::list(conn, true)?.iter().filter(|r| r.account.is_hidden).count(),
    }))
}

fn create_rule(conn: &Connection, a: &Args<'_>) -> Result<Value> {
    let mut pattern = a.text("pattern").map(String::from);
    let mut direction = a.text("direction").and_then(Direction::parse);
    if let Some(id) = a.text("fromTransactionId") {
        let (suggested, learned) = rules::suggest(conn, id)?;
        pattern.get_or_insert(suggested);
        direction.get_or_insert(learned);
    }
    let Some(pattern) = pattern else { return invalid("Informe pattern ou fromTransactionId.") };
    let direction = direction.unwrap_or(Direction::Any);
    let new = NewRule {
        name: a.need("name").to_owned(),
        pattern: pattern.clone(),
        match_type: a.text("matchType").and_then(MatchType::parse).unwrap_or(MatchType::Contains),
        direction,
        set_category_id: a.text("setCategoryId").map(String::from),
        set_description: a.text("setDescription").map(String::from),
        set_excluded: a.flag("hideFromReports", false).then_some(true),
        ..NewRule::default()
    };
    let created = rules::create(conn, new, a.flag("applyToExisting", true))?;
    Ok(
        json!({ "ruleId": created.id, "pattern": pattern, "direction": direction, "transactionsUpdated": created.changed }),
    )
}
