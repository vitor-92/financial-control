//! The app's category taxonomy (pt-BR), wired to the 50/30/20 planner through `Group`:
//! essencial = needs (50%), estilo = wants (30%), financeiro = savings and debt (20%).

use crate::money::Cents;
use crate::text::{fold, normalize};
use crate::text_enum;
use serde::Serialize;
use std::collections::HashSet;

text_enum!(Kind { Expense = "expense", Income = "income", Transfer = "transfer" });
text_enum!(Group {
    Renda = "renda",
    Essencial = "essencial",
    Estilo = "estilo",
    Financeiro = "financeiro",
    Transferencia = "transferencia",
});

impl Group {
    /// A category's kind always follows its group.
    pub const fn kind(self) -> Kind {
        match self {
            Self::Renda => Kind::Income,
            Self::Transferencia => Kind::Transfer,
            _ => Kind::Expense,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct CategoryDef {
    pub id: &'static str,
    pub name: &'static str,
    pub group: Group,
    /// Lucide icon name.
    pub icon: &'static str,
    pub color: &'static str,
}

const fn def(
    id: &'static str,
    name: &'static str,
    group: Group,
    icon: &'static str,
    color: &'static str,
) -> CategoryDef {
    CategoryDef { id, name, group, icon, color }
}

#[rustfmt::skip]
pub const SYSTEM_CATEGORIES: &[CategoryDef] = &[
    def("salario", "Salário", Group::Renda, "briefcase", "#16a34a"),
    def("renda-extra", "Renda extra", Group::Renda, "sparkles", "#22c55e"),
    def("rendimentos", "Rendimentos", Group::Renda, "trending-up", "#15803d"),
    def("outras-receitas", "Outras receitas", Group::Renda, "arrow-down-left", "#4ade80"),
    def("moradia", "Moradia", Group::Essencial, "house", "#2563eb"),
    def("contas-casa", "Contas da casa", Group::Essencial, "plug", "#3b82f6"),
    def("mercado", "Mercado", Group::Essencial, "shopping-basket", "#0ea5e9"),
    def("transporte", "Transporte", Group::Essencial, "car", "#06b6d4"),
    def("saude", "Saúde", Group::Essencial, "heart-pulse", "#ef4444"),
    def("educacao", "Educação", Group::Essencial, "graduation-cap", "#8b5cf6"),
    def("seguros", "Seguros", Group::Essencial, "shield", "#6366f1"),
    def("impostos-taxas", "Impostos e taxas", Group::Essencial, "landmark", "#64748b"),
    def("restaurantes", "Restaurantes e delivery", Group::Estilo, "utensils", "#f97316"),
    def("compras", "Compras", Group::Estilo, "shopping-bag", "#ec4899"),
    def("assinaturas", "Assinaturas", Group::Estilo, "repeat", "#a855f7"),
    def("lazer", "Lazer", Group::Estilo, "party-popper", "#f59e0b"),
    def("viagens", "Viagens", Group::Estilo, "plane", "#14b8a6"),
    def("bem-estar", "Academia e bem-estar", Group::Estilo, "dumbbell", "#84cc16"),
    def("pets", "Pets", Group::Estilo, "paw-print", "#d97706"),
    def("presentes-doacoes", "Presentes e doações", Group::Estilo, "gift", "#e11d48"),
    def("pix-terceiros", "Pix e transferências a terceiros", Group::Estilo, "send", "#94a3b8"),
    def("outros", "Outros", Group::Estilo, "circle-help", "#9ca3af"),
    def("investimentos", "Investimentos", Group::Financeiro, "piggy-bank", "#059669"),
    def("dividas", "Empréstimos e financiamentos", Group::Financeiro, "receipt", "#dc2626"),
    def("tarifas-juros", "Tarifas e juros", Group::Financeiro, "percent", "#b91c1c"),
    def("transferencias", "Transferências entre contas", Group::Transferencia, "arrow-left-right", "#78716c"),
    def("pagamento-fatura", "Pagamento de fatura", Group::Transferencia, "credit-card", "#a8a29e"),
];

/// Pluggy category (hierarchical code) to app category; the longest prefix wins.
#[rustfmt::skip]
const PLUGGY_PREFIXES: &[(&str, &str)] = &[
    ("0101", "salario"),
    ("0102", "salario"), // aposentadoria
    ("0103", "renda-extra"),
    ("0104", "outras-receitas"),
    ("0105", "renda-extra"),
    ("01", "outras-receitas"),
    ("0201", "tarifas-juros"),
    ("0202", "tarifas-juros"),
    ("02", "dividas"),
    ("0306", "rendimentos"),
    ("03", "investimentos"),
    ("04", "transferencias"), // mesma titularidade
    ("0506", "transferencias"), // interna
    ("0510", "pagamento-fatura"),
    ("05", "pix-terceiros"),
    ("0601", "transferencias"), // saldo bloqueado
    ("06", "outros"), // pensão alimentícia (revisar)
    ("0701", "contas-casa"), // internet, celular, TV
    ("0702", "educacao"),
    ("0703", "bem-estar"),
    ("0704", "lazer"),
    ("07", "contas-casa"),
    ("0803", "pets"),
    ("0809", "outras-receitas"), // cashback
    ("08", "compras"),
    ("09", "assinaturas"),
    ("10", "mercado"),
    ("11", "restaurantes"),
    ("12", "viagens"),
    ("13", "presentes-doacoes"),
    ("14", "lazer"),
    ("15", "impostos-taxas"),
    ("16", "tarifas-juros"),
    ("1701", "moradia"),
    ("1702", "contas-casa"),
    ("1704", "impostos-taxas"), // IPTU
    ("17", "moradia"),
    ("18", "saude"),
    ("19", "transporte"),
    ("20", "seguros"),
    ("21", "lazer"),
];

pub const CARD_BILL: &str = "pagamento-fatura";
pub const INVESTMENTS: &str = "investimentos";
pub const TRANSFERS: &str = "transferencias";
pub const OTHER_EXPENSES: &str = "outros";
pub const OTHER_INCOME: &str = "outras-receitas";

/// Categories whose Pluggy mapping is ambiguous enough for a human to confirm.
const LOW_CONFIDENCE: &[&str] = &["pix-terceiros", OTHER_EXPENSES, OTHER_INCOME];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MappedCategory {
    pub category_id: &'static str,
    pub confident: bool,
}

/// Banks often report a card bill as a generic transfer; the description is unambiguous.
pub fn is_card_bill_payment(description: &str, amount_cents: Cents) -> bool {
    let text = normalize(description);
    let mut words = text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty());
    if amount_cents >= 0 || !matches!(words.next(), Some("pagamento" | "pagto" | "pgto")) {
        return false;
    }
    match words.next() {
        Some("de" | "da") => words.next() == Some("fatura"),
        word => word == Some("fatura"),
    }
}

/// Maps a Pluggy category taking money direction into account: an inbound "Transfer - PIX" is
/// income-like, an outbound one is spending.
pub fn map_pluggy_category(pluggy_id: Option<&str>, amount_cents: Cents) -> MappedCategory {
    let inflow = amount_cents > 0;
    let fallback = if inflow { OTHER_INCOME } else { OTHER_EXPENSES };
    let Some(pluggy_id) = pluggy_id.filter(|id| !id.is_empty()) else {
        return MappedCategory { category_id: fallback, confident: false };
    };
    let hit = PLUGGY_PREFIXES.iter().filter(|(p, _)| pluggy_id.starts_with(p)).max_by_key(|(p, _)| p.len());
    let category_id = match hit.map_or(fallback, |(_, id)| *id) {
        "pix-terceiros" if inflow => OTHER_INCOME,
        "rendimentos" if !inflow => INVESTMENTS,
        INVESTMENTS if inflow => TRANSFERS, // redemption
        id => id,
    };
    let is_expense = SYSTEM_CATEGORIES.iter().any(|c| c.id == category_id && c.group.kind() == Kind::Expense);
    // An inflow in an expense category is a refund: it nets against spending, but gets reviewed.
    let refund = inflow && is_expense;
    MappedCategory { category_id, confident: !refund && !LOW_CONFIDENCE.contains(&category_id) }
}

/// "Financiamento do carro" -> "financiamento-do-carro".
pub fn slugify(name: &str) -> String {
    let folded = fold(name);
    let words: Vec<&str> = folded.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let mut slug = words.join("-");
    slug.truncate(40);
    slug.trim_end_matches('-').to_owned()
}

/// First free id: "academia", then "academia-2", "academia-3"...
pub fn unique_category_id(name: &str, taken: &HashSet<String>) -> String {
    let base = Some(slugify(name)).filter(|s| !s.is_empty()).unwrap_or_else(|| "categoria".into());
    if !taken.contains(&base) {
        return base;
    }
    (2u32..).map(|i| format!("{base}-{i}")).find(|id| !taken.contains(id)).unwrap_or(base)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_pluggy_categories() {
        for (id, amount, expected, confident) in [
            ("10000000", -100, "mercado", true),
            ("11020000", -100, "restaurantes", true),
            ("09020000", -100, "assinaturas", true),
            ("05100000", -100, "pagamento-fatura", true),
            ("04020000", -100, "transferencias", true),
            ("01010000", 100, "salario", true),
            ("200300000", -100, "seguros", true), // Pluggy uses 9-digit ids for insurance
            ("17020002", -100, "contas-casa", true),
            ("05070000", -100, "pix-terceiros", false),
            ("05070000", 100, "outras-receitas", false),
            ("03060000", -100, "investimentos", true),
            ("03010000", 100, "transferencias", true),
            ("11000000", 2000, "restaurantes", false), // refund
        ] {
            let mapped = map_pluggy_category(Some(id), amount);
            assert_eq!((mapped.category_id, mapped.confident), (expected, confident), "{id} {amount}");
        }
        assert_eq!(map_pluggy_category(None, -1).category_id, "outros");
        assert_eq!(map_pluggy_category(None, 1).category_id, "outras-receitas");
        assert_eq!(map_pluggy_category(Some("99999999"), -1).category_id, "outros");
    }

    #[test]
    fn every_mapping_points_to_a_real_category() {
        for (prefix, id) in PLUGGY_PREFIXES {
            assert!(SYSTEM_CATEGORIES.iter().any(|c| c.id == *id), "{prefix} -> {id}");
        }
    }

    #[test]
    fn slugs_and_free_ids() {
        assert_eq!(slugify("Financiamento do Carro"), "financiamento-do-carro");
        assert_eq!(slugify("  Educação & Cursos!! "), "educacao-cursos");
        assert_eq!(slugify("💸"), "");
        let mut taken: HashSet<String> = SYSTEM_CATEGORIES.iter().map(|c| c.id.to_owned()).collect();
        assert_eq!(unique_category_id("Mercado", &taken), "mercado-2");
        assert_eq!(unique_category_id("💸", &taken), "categoria");
        assert_eq!(unique_category_id("Financiamento", &taken), "financiamento");
        taken.insert("mercado-2".into());
        assert_eq!(unique_category_id("Mercado", &taken), "mercado-3");
    }

    #[test]
    fn recognizes_outgoing_card_bills_only() {
        assert!(is_card_bill_payment("Pagamento de fatura", -100_00));
        assert!(is_card_bill_payment("PAGTO. FATURA CARTAO", -100_00));
        assert!(!is_card_bill_payment("Pagamento de fatura", 100_00));
        assert!(!is_card_bill_payment("Pagamento de faturamento", -1));
        assert!(!is_card_bill_payment("Pix para Fatura Ltda", -1));
    }
}
