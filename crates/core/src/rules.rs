//! User-defined categorization rules.

use crate::money::Cents;
use crate::text::{merchant_key, normalize};
use crate::text_enum;
use fancy_regex::{Regex, RegexBuilder};
use serde::Serialize;

text_enum!(MatchType { Contains = "contains", Equals = "equals", StartsWith = "starts_with", Regex = "regex" });
text_enum!(Direction { Any = "any", In = "in", Out = "out" });

impl Direction {
    pub fn accepts(self, amount_cents: Cents) -> bool {
        match self {
            Self::Any => true,
            Self::In => amount_cents > 0,
            Self::Out => amount_cents < 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleSpec {
    pub id: String,
    pub priority: i64,
    pub enabled: bool,
    pub match_type: MatchType,
    pub pattern: String,
    pub direction: Direction,
    pub min_amount_cents: Option<Cents>,
    pub max_amount_cents: Option<Cents>,
    pub account_id: Option<String>,
    pub set_category_id: Option<String>,
    pub set_description: Option<String>,
    pub set_excluded: Option<bool>,
}

#[derive(Debug, Clone, Copy)]
pub struct RuleTarget<'a> {
    pub description: &'a str,
    pub description_raw: Option<&'a str>,
    pub merchant_name: Option<&'a str>,
    pub amount_cents: Cents,
    pub account_id: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct RuleEffect {
    pub rule_id: String,
    pub category_id: Option<String>,
    pub description: Option<String>,
    pub is_excluded: Option<bool>,
}

/// Whether the user's regular expression is usable (case-insensitive, bounded backtracking).
pub fn compile_pattern(pattern: &str) -> Option<Regex> {
    RegexBuilder::new(pattern).case_insensitive(true).backtrack_limit(100_000).build().ok()
}

/// A rule without text is allowed only when an amount or an account narrows it, so an empty rule
/// can never swallow every transaction. Direction alone is not enough.
pub fn has_non_text_condition(min: Option<Cents>, max: Option<Cents>, account_id: Option<&str>) -> bool {
    min.is_some() || max.is_some() || account_id.is_some()
}

enum Matcher {
    Nothing,
    AnyText,
    Text(MatchType, String),
    Pattern(Box<Regex>),
}

/// A rule prepared for matching many transactions: the pattern is compiled only once.
pub struct CompiledRule<'a> {
    spec: &'a RuleSpec,
    matcher: Matcher,
}

impl<'a> CompiledRule<'a> {
    pub fn new(spec: &'a RuleSpec) -> Self {
        let narrowed = has_non_text_condition(spec.min_amount_cents, spec.max_amount_cents, spec.account_id.as_deref());
        let matcher = if !spec.enabled {
            Matcher::Nothing
        } else if spec.pattern.trim().is_empty() {
            if narrowed { Matcher::AnyText } else { Matcher::Nothing }
        } else if spec.match_type == MatchType::Regex {
            // An invalid pattern never matches and never fails the sync.
            compile_pattern(&spec.pattern).map_or(Matcher::Nothing, |re| Matcher::Pattern(Box::new(re)))
        } else {
            match normalize(&spec.pattern) {
                needle if needle.is_empty() => Matcher::Nothing,
                needle => Matcher::Text(spec.match_type, needle),
            }
        };
        Self { spec, matcher }
    }

    pub fn matches(&self, tx: &RuleTarget<'_>) -> bool {
        let rule = self.spec;
        if rule.account_id.as_deref().is_some_and(|id| id != tx.account_id) || !rule.direction.accepts(tx.amount_cents)
        {
            return false;
        }
        let abs = tx.amount_cents.abs();
        if rule.min_amount_cents.is_some_and(|min| abs < min) || rule.max_amount_cents.is_some_and(|max| abs > max) {
            return false;
        }
        let mut texts = [Some(tx.description), tx.description_raw, tx.merchant_name]
            .into_iter()
            .flatten()
            .filter(|t| !t.is_empty());
        match &self.matcher {
            Matcher::Nothing => false,
            Matcher::AnyText => true,
            Matcher::Pattern(re) => texts.any(|t| re.is_match(t).unwrap_or(false)),
            Matcher::Text(kind, needle) => texts.map(normalize).any(|t| match kind {
                MatchType::Equals => t == *needle,
                MatchType::StartsWith => t.starts_with(needle.as_str()),
                _ => t.contains(needle.as_str()),
            }),
        }
    }
}

pub fn rule_matches(rule: &RuleSpec, tx: &RuleTarget<'_>) -> bool {
    CompiledRule::new(rule).matches(tx)
}

/// The user's rules ordered by (priority, id): the first match wins, deterministically.
pub struct RuleSet<'a>(Vec<CompiledRule<'a>>);

impl<'a> RuleSet<'a> {
    pub fn new(rules: &'a [RuleSpec]) -> Self {
        let mut ordered: Vec<&RuleSpec> = rules.iter().filter(|r| r.enabled).collect();
        ordered.sort_by(|a, b| a.priority.cmp(&b.priority).then_with(|| a.id.cmp(&b.id)));
        Self(ordered.into_iter().map(CompiledRule::new).collect())
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn apply(&self, tx: &RuleTarget<'_>) -> Option<RuleEffect> {
        let rule = self.0.iter().find(|r| r.matches(tx))?.spec;
        let present = |value: &Option<String>| value.clone().filter(|v| !v.is_empty());
        Some(RuleEffect {
            rule_id: rule.id.clone(),
            category_id: present(&rule.set_category_id),
            description: present(&rule.set_description),
            is_excluded: rule.set_excluded,
        })
    }
}

/// Pattern suggested by "criar regra a partir desta transação".
pub fn suggest_pattern(description: &str, merchant_name: Option<&str>) -> String {
    let source = merchant_name.filter(|m| !m.is_empty()).unwrap_or(description);
    let key = merchant_key(source);
    if key.is_empty() { normalize(description) } else { key }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule() -> RuleSpec {
        RuleSpec {
            id: "r1".into(),
            priority: 100,
            enabled: true,
            match_type: MatchType::Contains,
            pattern: "ifood".into(),
            direction: Direction::Any,
            min_amount_cents: None,
            max_amount_cents: None,
            account_id: None,
            set_category_id: Some("restaurantes".into()),
            set_description: None,
            set_excluded: None,
        }
    }

    fn tx(description: &str, amount_cents: Cents) -> RuleTarget<'_> {
        RuleTarget { description, description_raw: None, merchant_name: None, amount_cents, account_id: "acc1" }
    }

    const IFOOD: &str = "PAG*IFOOD 23/11";

    #[test]
    fn matches_ignoring_case_and_accents() {
        assert!(rule_matches(&RuleSpec { pattern: "IFÓOD".into(), ..rule() }, &tx(IFOOD, -4590)));
    }

    #[test]
    fn respects_direction_amount_and_account() {
        let target = tx(IFOOD, -4590);
        assert!(!rule_matches(&RuleSpec { direction: Direction::In, ..rule() }, &target));
        assert!(!rule_matches(&RuleSpec { min_amount_cents: Some(5000), ..rule() }, &target));
        assert!(rule_matches(&RuleSpec { max_amount_cents: Some(5000), ..rule() }, &target));
        assert!(!rule_matches(&RuleSpec { account_id: Some("other".into()), ..rule() }, &target));
        assert!(!rule_matches(&RuleSpec { enabled: false, ..rule() }, &target));
    }

    #[test]
    fn regex_rules_work_and_invalid_ones_never_match() {
        let regex = |p: &str| RuleSpec { match_type: MatchType::Regex, pattern: p.into(), ..rule() };
        assert!(rule_matches(&regex("^pag\\*if"), &tx(IFOOD, -1)));
        assert!(rule_matches(&regex("ifood(?! mercado)"), &tx(IFOOD, -1)));
        assert!(!rule_matches(&regex("(["), &tx(IFOOD, -1)));
    }

    #[test]
    fn lowest_priority_wins() {
        let rules = [
            RuleSpec { id: "b".into(), priority: 50, set_category_id: Some("lazer".into()), ..rule() },
            RuleSpec { id: "a".into(), priority: 10, set_description: Some("iFood".into()), ..rule() },
        ];
        let effect = RuleSet::new(&rules).apply(&tx(IFOOD, -1)).unwrap();
        assert_eq!(
            effect,
            RuleEffect {
                rule_id: "a".into(),
                category_id: Some("restaurantes".into()),
                description: Some("iFood".into()),
                is_excluded: None
            }
        );
        assert!(RuleSet::new(&[rule()]).apply(&tx("UBER", -1)).is_none());
    }

    #[test]
    fn suggests_the_merchant() {
        assert_eq!(suggest_pattern("PAG*IFOOD 23/11 SAO PAULO", None), "ifood");
        assert_eq!(suggest_pattern("NETFLIX.COM", Some("Netflix")), "netflix");
    }

    #[test]
    fn amount_only_rules_match_exactly() {
        let by_amount = RuleSpec {
            pattern: String::new(),
            direction: Direction::Out,
            min_amount_cents: Some(260_000),
            max_amount_cents: Some(260_000),
            ..rule()
        };
        assert!(rule_matches(&by_amount, &tx("Pix enviado|Banco X", -260_000)));
        assert!(!rule_matches(&by_amount, &tx("Pix enviado|Banco X", -260_001)));
        assert!(!rule_matches(&by_amount, &tx("Recebido", 260_000)));
    }

    #[test]
    fn a_rule_that_narrows_nothing_matches_nothing() {
        assert!(!rule_matches(&RuleSpec { pattern: String::new(), ..rule() }, &tx(IFOOD, -1)));
        assert!(!rule_matches(&RuleSpec { pattern: "  ".into(), direction: Direction::Out, ..rule() }, &tx(IFOOD, -1)));
        assert!(!has_non_text_condition(None, None, None));
        assert!(has_non_text_condition(Some(0), None, None));
        assert!(has_non_text_condition(None, None, Some("acc")));
    }
}
