//! Institution catalogue for the "which bank?" picker: grouping and order only. Which connectors
//! exist depends on the Pluggy plan, so availability is never hard-coded.

use crate::institutions::is_aggregator;
use crate::text::{compare, fold};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BankOption {
    pub id: i64,
    pub name: String,
    pub image_url: Option<String>,
    pub primary_color: Option<String>,
    #[serde(rename = "type")]
    pub kind: String,
    pub is_open_finance: bool,
    pub is_sandbox: bool,
    /// Login happens on the institution's own site or app.
    pub oauth: bool,
    pub health: String,
    pub is_beta: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct BankGroup {
    pub section: &'static str,
    pub label: &'static str,
    pub banks: Vec<BankOption>,
}

const SECTIONS: [(&str, &str); 6] = [
    ("recomendado", "Recomendado"),
    ("bancos", "Bancos, carteiras e cartões"),
    ("empresas", "Contas PJ"),
    ("investimentos", "Investimentos"),
    ("outros", "Outros"),
    ("teste", "Instituições de teste (sandbox)"),
];

/// Most used institutions in Brazil, shown first inside their section.
const POPULAR: [&str; 14] = [
    "nubank",
    "itau",
    "bradesco",
    "banco do brasil",
    "santander",
    "caixa",
    "inter",
    "c6",
    "btg",
    "xp",
    "mercado pago",
    "picpay",
    "sicoob",
    "sicredi",
];

/// "#820ad1" from "820AD1" or "#820ad1"; anything else is dropped.
pub fn hex_color(raw: Option<&str>) -> Option<String> {
    let digits = raw?.trim().trim_start_matches('#');
    (digits.len() == 6 && digits.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| format!("#{}", digits.to_ascii_lowercase()))
}

pub fn section_of(bank: &BankOption) -> &'static str {
    if bank.is_sandbox {
        return "teste";
    }
    if is_aggregator(&bank.name) {
        return "recomendado";
    }
    match bank.kind.as_str() {
        "PERSONAL_BANK" | "PAYMENT_ACCOUNT" | "DIGITAL_ECONOMY" => "bancos",
        "BUSINESS_BANK" => "empresas",
        "INVESTMENT" => "investimentos",
        _ => "outros",
    }
}

fn popularity(name: &str) -> usize {
    let name = fold(name);
    let bare = name.strip_prefix("banco ").unwrap_or(&name);
    let starts =
        |text: &str, p: &str| text.strip_prefix(p).is_some_and(|rest| rest.is_empty() || rest.starts_with(' '));
    POPULAR.iter().position(|p| starts(&name, p) || starts(bare, p)).unwrap_or(POPULAR.len())
}

/// Popular first, then alphabetical; Open Finance before a direct connector of the same name.
pub fn group_banks(mut banks: Vec<BankOption>) -> Vec<BankGroup> {
    banks.sort_by(|a, b| {
        popularity(&a.name)
            .cmp(&popularity(&b.name))
            .then_with(|| compare(&a.name, &b.name))
            .then_with(|| b.is_open_finance.cmp(&a.is_open_finance))
    });
    SECTIONS
        .iter()
        .map(|&(section, label)| BankGroup {
            section,
            label,
            banks: banks.iter().filter(|b| section_of(b) == section).cloned().collect(),
        })
        .filter(|g| !g.banks.is_empty())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bank(id: i64, name: &str, kind: &str) -> BankOption {
        BankOption {
            id,
            name: name.into(),
            image_url: None,
            primary_color: None,
            kind: kind.into(),
            is_open_finance: false,
            is_sandbox: false,
            oauth: false,
            health: "ONLINE".into(),
            is_beta: false,
        }
    }

    #[test]
    fn normalizes_colors() {
        assert_eq!(hex_color(Some("820AD1")).as_deref(), Some("#820ad1"));
        assert_eq!(hex_color(Some("#820ad1")).as_deref(), Some("#820ad1"));
        assert_eq!(hex_color(Some("red")), None);
        assert_eq!(hex_color(None), None);
    }

    #[test]
    fn recommended_first_sandbox_last() {
        let sandbox = |id, kind| BankOption { is_sandbox: true, ..bank(id, "Pluggy Bank", kind) };
        let groups = group_banks(vec![
            sandbox(2, "PERSONAL_BANK"),
            sandbox(16, "INVESTMENT"),
            bank(200, "MeuPluggy", "PERSONAL_BANK"),
            bank(601, "Itaú", "PERSONAL_BANK"),
            bank(700, "XP Investimentos", "INVESTMENT"),
            bank(800, "Empresa Bank", "BUSINESS_BANK"),
            bank(9, "Vivo", "TELECOMMUNICATION"),
        ]);
        let sections: Vec<_> = groups.iter().map(|g| g.section).collect();
        assert_eq!(sections, ["recomendado", "bancos", "empresas", "investimentos", "outros", "teste"]);
        assert_eq!(groups[5].banks.len(), 2);
    }

    #[test]
    fn popular_first_then_alphabetical() {
        let names = ["Agibank", "Banco Inter", "Itaú", "Nubank"];
        let groups = group_banks(names.iter().map(|n| bank(1, n, "PERSONAL_BANK")).collect());
        let order: Vec<_> = groups[0].banks.iter().map(|b| b.name.as_str()).collect();
        assert_eq!(order, ["Nubank", "Itaú", "Banco Inter", "Agibank"]);
    }

    #[test]
    fn open_finance_wins_a_tie() {
        let open = BankOption { is_open_finance: true, ..bank(2, "Nubank", "PERSONAL_BANK") };
        let groups = group_banks(vec![bank(1, "Nubank", "PERSONAL_BANK"), open]);
        assert_eq!(groups[0].banks.iter().map(|b| b.id).collect::<Vec<_>>(), [2, 1]);
    }
}
