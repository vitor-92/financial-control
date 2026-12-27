//! Natural-language bulk recategorization ("todas as saídas de 2600 são financiamento").
//!
//! The model only turns the sentence into a [`ModelCommand`]. Everything after that is local and
//! deterministic: validation, cents, matching, preview and the rule for future transactions.
//! The model never sees a transaction (ADR-0007).

use crate::categories::Group;
use crate::money::{Cents, format_brl, to_cents};
use crate::rules::{Direction, MatchType, RuleSpec, RuleTarget, rule_matches};
use crate::text::truncate;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// Structured output from the model. Amounts in reais, as the user said them.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelCommand {
    pub understood: bool,
    /// Why it could not be understood (pt-BR).
    pub reason: Option<String>,
    pub summary: String,
    pub text: Option<String>,
    pub match_type: MatchType,
    pub direction: Direction,
    pub min_amount: Option<f64>,
    pub max_amount: Option<f64>,
    pub current_category_id: Option<String>,
    pub target_category_id: Option<String>,
    pub new_category_name: Option<String>,
    pub new_category_group: Option<Group>,
    pub apply_to_future: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub text: Option<String>,
    pub match_type: MatchType,
    pub direction: Direction,
    pub min_amount_cents: Option<Cents>,
    pub max_amount_cents: Option<Cents>,
    pub current_category_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewCategory {
    pub name: String,
    pub group: Group,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", untagged)]
pub enum Target {
    Existing { category_id: String },
    New { new_category: NewCategory },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub filter: Filter,
    pub target: Target,
    pub apply_to_future: bool,
    pub summary: String,
}

const MAX_NAME: usize = 60;
const MAX_TEXT: usize = 200;
const MAX_SUMMARY: usize = 300;

fn present(text: Option<&str>) -> Option<&str> {
    text.map(str::trim).filter(|t| !t.is_empty())
}

impl Filter {
    fn has_rule_condition(&self) -> bool {
        self.text.is_some() || self.min_amount_cents.is_some() || self.max_amount_cents.is_some()
    }

    pub fn is_empty(&self) -> bool {
        !self.has_rule_condition() && self.current_category_id.is_none()
    }

    /// A rule can express text, amount and direction, but not "currently in category X". Dropping
    /// that condition would make the rule broader than the preview the user confirmed.
    pub fn can_become_rule(&self) -> bool {
        self.current_category_id.is_none() && self.has_rule_condition()
    }

    fn as_rule(&self) -> RuleSpec {
        RuleSpec {
            id: "command".into(),
            priority: 0,
            enabled: true,
            match_type: self.match_type,
            pattern: self.text.clone().unwrap_or_default(),
            direction: self.direction,
            min_amount_cents: self.min_amount_cents,
            max_amount_cents: self.max_amount_cents,
            account_id: None,
            set_category_id: None,
            set_description: None,
            set_excluded: None,
        }
    }

    pub fn matches(&self, tx: &RuleTarget<'_>, category_id: Option<&str>) -> bool {
        if self.current_category_id.is_some() && self.current_category_id.as_deref() != category_id {
            return false;
        }
        if self.has_rule_condition() {
            rule_matches(&self.as_rule(), tx)
        } else {
            self.current_category_id.is_some() && self.direction.accepts(tx.amount_cents)
        }
    }

    /// Readable name for the saved rule: "Assistente: “uber” · ≥ R$ 10,00 → Transporte".
    pub fn rule_name(&self, category_name: &str) -> String {
        let mut parts = Vec::new();
        if let Some(text) = &self.text {
            parts.push(format!("“{text}”"));
        }
        match (self.min_amount_cents, self.max_amount_cents) {
            (Some(min), Some(max)) if min == max => parts.push(format_brl(min)),
            (min, max) => {
                parts.extend(min.map(|v| format!("≥ {}", format_brl(v))));
                parts.extend(max.map(|v| format!("≤ {}", format_brl(v))));
            }
        }
        truncate(&format!("Assistente: {} → {category_name}", parts.join(" · ")), 80).to_owned()
    }
}

impl Command {
    /// The command travels to the window and back before it is applied, so it is checked again.
    pub fn validate(&self) -> Result<(), String> {
        if self.filter.is_empty() {
            return Err("Filtro vazio: nada foi alterado.".into());
        }
        let amounts = [self.filter.min_amount_cents, self.filter.max_amount_cents];
        let long = |t: Option<&str>, max: usize| t.is_some_and(|t| t.chars().count() > max);
        let bad_target = match &self.target {
            Target::Existing { category_id } => category_id.is_empty(),
            Target::New { new_category } => {
                new_category.name.trim().is_empty() || long(Some(&new_category.name), MAX_NAME)
            }
        };
        if amounts.into_iter().flatten().any(|v| v < 0)
            || long(self.filter.text.as_deref(), MAX_TEXT)
            || long(Some(&self.summary), MAX_SUMMARY)
            || bad_target
        {
            return Err("Pedido inválido: refaça a prévia.".into());
        }
        Ok(())
    }
}

/// Validates and normalizes the model's output against the real category catalogue.
pub fn command_from_model(raw: &ModelCommand, known: &HashSet<String>) -> Result<Command, String> {
    if !raw.understood {
        return Err(present(raw.reason.as_deref())
            .unwrap_or("Não entendi o pedido. Tente algo como “todas as saídas de R$ 2.600 são financiamento”.")
            .to_owned());
    }
    let cents = |amount: Option<f64>| amount.and_then(|a| to_cents(a.abs()));
    let (mut min, mut max) = (cents(raw.min_amount), cents(raw.max_amount));
    if let (Some(low), Some(high)) = (min, max)
        && low > high
    {
        (min, max) = (Some(high), Some(low));
    }
    let known_id = |id: &Option<String>| id.clone().filter(|id| known.contains(id));
    let filter = Filter {
        text: present(raw.text.as_deref()).map(|t| truncate(t, MAX_TEXT).to_owned()),
        // The model may only ask for plain text matches.
        match_type: if raw.match_type == MatchType::Regex { MatchType::Contains } else { raw.match_type },
        direction: raw.direction,
        min_amount_cents: min,
        max_amount_cents: max,
        current_category_id: known_id(&raw.current_category_id),
    };
    if filter.is_empty() {
        return Err(
            "O pedido ficou amplo demais: diga um texto da descrição, um valor ou a categoria atual das transações."
                .into(),
        );
    }

    let target = if let Some(category_id) = known_id(&raw.target_category_id) {
        if filter.current_category_id.as_ref() == Some(&category_id) {
            return Err("As transações já estão nessa categoria.".into());
        }
        Target::Existing { category_id }
    } else if let Some(name) = present(raw.new_category_name.as_deref()) {
        let by_direction = if raw.direction == Direction::In { Group::Renda } else { Group::Estilo };
        Target::New {
            new_category: NewCategory {
                name: truncate(name, MAX_NAME).trim_end().to_owned(),
                group: raw.new_category_group.unwrap_or(by_direction),
            },
        }
    } else {
        return Err("Não identifiquei a categoria de destino. Diga para qual categoria as transações devem ir.".into());
    };

    Ok(Command {
        apply_to_future: raw.apply_to_future && filter.can_become_rule(),
        filter,
        target,
        summary: truncate(present(Some(&raw.summary)).unwrap_or("Recategorizar transações"), MAX_SUMMARY).to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn known() -> HashSet<String> {
        ["dividas", "pix-terceiros", "salario", "outros"].map(String::from).into()
    }

    fn raw() -> ModelCommand {
        ModelCommand {
            understood: true,
            reason: None,
            summary: "Saídas de R$ 2.600 → Empréstimos e financiamentos".into(),
            text: None,
            match_type: MatchType::Contains,
            direction: Direction::Out,
            min_amount: Some(2600.0),
            max_amount: Some(2600.0),
            current_category_id: None,
            target_category_id: Some("dividas".into()),
            new_category_name: None,
            new_category_group: None,
            apply_to_future: true,
        }
    }

    fn run(raw: &ModelCommand) -> Result<Command, String> {
        command_from_model(raw, &known())
    }

    fn filter() -> Filter {
        run(&raw()).unwrap().filter
    }

    fn tx(amount_cents: Cents) -> RuleTarget<'static> {
        RuleTarget {
            description: "Pix enviado|Banco",
            description_raw: None,
            merchant_name: None,
            amount_cents,
            account_id: "a",
        }
    }

    const PIX: Option<&str> = Some("pix-terceiros");

    #[test]
    fn converts_reais_and_keeps_a_known_target() {
        let c = run(&raw()).unwrap();
        assert_eq!(c.filter.min_amount_cents, Some(260_000));
        assert_eq!(c.target, Target::Existing { category_id: "dividas".into() });
        assert!(c.apply_to_future);
    }

    #[test]
    fn normalizes_negative_and_swapped_amounts() {
        let f = run(&ModelCommand { min_amount: Some(-2700.5), max_amount: Some(2500.0), ..raw() }).unwrap().filter;
        assert_eq!((f.min_amount_cents, f.max_amount_cents), (Some(250_000), Some(270_050)));
    }

    #[test]
    fn explains_what_was_not_understood() {
        let r = run(&ModelCommand { understood: false, reason: Some("Faltou o valor.".into()), ..raw() });
        assert_eq!(r.unwrap_err(), "Faltou o valor.");
    }

    #[test]
    fn rejects_too_broad_targetless_and_no_op_requests() {
        assert!(run(&ModelCommand { min_amount: None, max_amount: None, text: Some("  ".into()), ..raw() }).is_err());
        assert!(run(&ModelCommand { target_category_id: None, ..raw() }).is_err());
        assert!(run(&ModelCommand { current_category_id: Some("dividas".into()), ..raw() }).is_err());
    }

    #[test]
    fn creates_a_named_category_when_the_target_is_unknown() {
        let new = |r: ModelCommand| match run(&r).unwrap().target {
            Target::New { new_category } => (new_category.name, new_category.group),
            other => panic!("{other:?}"),
        };
        let named = ModelCommand {
            target_category_id: Some("inexistente".into()),
            new_category_name: Some(" Financiamento do carro ".into()),
            new_category_group: Some(Group::Financeiro),
            ..raw()
        };
        assert_eq!(new(named), ("Financiamento do carro".into(), Group::Financeiro));
        let inbound = ModelCommand {
            direction: Direction::In,
            target_category_id: None,
            new_category_name: Some("Freela".into()),
            ..raw()
        };
        assert_eq!(new(inbound), ("Freela".into(), Group::Renda));
    }

    #[test]
    fn a_current_category_never_becomes_a_rule() {
        let c = run(&ModelCommand { current_category_id: Some("pix-terceiros".into()), ..raw() }).unwrap();
        assert!(!c.apply_to_future && !c.filter.can_become_rule());
        let unknown = run(&ModelCommand { current_category_id: Some("nao-existe".into()), ..raw() }).unwrap();
        assert_eq!(unknown.filter.current_category_id, None);
    }

    #[test]
    fn matches_amount_direction_and_text() {
        assert!(filter().matches(&tx(-260_000), PIX));
        assert!(!filter().matches(&tx(260_000), PIX));
        assert!(!filter().matches(&tx(-259_999), PIX));
        let by_text = Filter { text: Some("BANCO".into()), min_amount_cents: None, max_amount_cents: None, ..filter() };
        assert!(by_text.matches(&tx(-1), PIX));
    }

    #[test]
    fn current_category_narrows_with_or_without_amount() {
        let both = Filter { current_category_id: PIX.map(String::from), ..filter() };
        assert!(both.matches(&tx(-260_000), PIX));
        assert!(!both.matches(&tx(-1), PIX));
        assert!(!both.matches(&tx(-260_000), Some("outros")));
        let only = Filter { min_amount_cents: None, max_amount_cents: None, ..both };
        assert!(only.matches(&tx(-1), PIX));
        assert!(!only.matches(&tx(100), PIX));
    }

    #[test]
    fn rule_names_are_readable_and_bounded() {
        let f = Filter { text: Some("financiamento".into()), ..filter() };
        let name = f.rule_name("Empréstimos");
        assert!(name.contains("financiamento") && name.contains("2.600,00") && !name.contains('≥'), "{name}");
        assert_eq!(f.rule_name(&"x".repeat(200)).chars().count(), 80);
    }

    #[test]
    fn commands_are_checked_again_before_applying() {
        let ok = run(&raw()).unwrap();
        assert!(ok.validate().is_ok());
        let empty = Filter { min_amount_cents: None, max_amount_cents: None, ..ok.filter.clone() };
        assert!(Command { filter: empty, ..ok.clone() }.validate().unwrap_err().contains("Filtro vazio"));
        let negative = Filter { min_amount_cents: Some(-1), ..ok.filter.clone() };
        assert!(Command { filter: negative, ..ok }.validate().is_err());
    }
}
