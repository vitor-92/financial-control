//! Institution identity. Aggregator connectors (MeuPluggy) create one item per bank but always
//! report the aggregator's name; the real bank only shows up in the account names.

use crate::text::fold;
use serde::Serialize;

struct Brand {
    /// Whole words looked up in the folded name.
    phrases: &'static [&'static str],
    name: &'static str,
    color: &'static str,
}

const fn brand(phrases: &'static [&'static str], name: &'static str, color: &'static str) -> Brand {
    Brand { phrases, name, color }
}

/// The first hit wins, so more specific names come first.
#[rustfmt::skip]
const BRANDS: &[Brand] = &[
    brand(&["nu pagamentos", "nubank", "nu financeira"], "Nubank", "#820ad1"),
    brand(&["banco inter", "inter sa", "inter s a"], "Inter", "#ff7a00"),
    brand(&["c6"], "C6 Bank", "#242424"),
    brand(&["itau", "iti"], "Itaú", "#ec7000"),
    brand(&["bradesco", "next"], "Bradesco", "#cc092f"),
    brand(&["banco do brasil", "bb"], "Banco do Brasil", "#465eff"),
    brand(&["santander"], "Santander", "#ec0000"),
    brand(&["caixa"], "Caixa", "#005ca9"),
    brand(&["btg"], "BTG Pactual", "#0b2341"),
    brand(&["xp"], "XP", "#1a1a1a"),
    brand(&["mercadopago", "mercado pago"], "Mercado Pago", "#009ee3"),
    brand(&["picpay"], "PicPay", "#11c76f"),
    brand(&["pagbank", "pagseguro"], "PagBank", "#1bb99a"),
    brand(&["sicoob"], "Sicoob", "#003641"),
    brand(&["sicredi"], "Sicredi", "#3fa110"),
    brand(&["neon"], "Neon", "#0a63e5"),
    brand(&["original"], "Banco Original", "#00a651"),
    brand(&["will bank"], "Will Bank", "#ffd500"),
    brand(&["agibank"], "Agibank", "#0065b3"),
    brand(&["safra"], "Safra", "#0b1f44"),
    brand(&["modal"], "Modal", "#1d1d1b"),
    brand(&["rico"], "Rico", "#ff5a00"),
    brand(&["clear"], "Clear", "#00a0e1"),
];

fn find_brand(name: &str) -> Option<&'static Brand> {
    let folded = fold(name);
    let words: Vec<&str> = folded.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let text = format!(" {} ", words.join(" "));
    BRANDS.iter().find(|b| {
        b.phrases.iter().any(|p| text.contains(&format!(" {p} "))) || (b.name == "Inter" && text.starts_with(" inter "))
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Institution {
    pub name: String,
    pub color: Option<&'static str>,
}

/// "Banco Exemplo S.A. - Instituição de Pagamento (Conta X)" -> "Banco Exemplo".
fn clean_legal_name(name: &str) -> String {
    let head = name.split(" - ").next().unwrap_or(name);
    let mut clean = head.split('(').next().unwrap_or(head).trim();
    let folded = fold(clean);
    for suffix in [" instituicao de pagamento", " s.a.", " s.a", " sa", " s a", " s. a.", " ltda.", " ltda"] {
        if folded.ends_with(suffix) {
            // Folding removes accents only, so characters line up one to one.
            let keep = clean.chars().count().saturating_sub(suffix.chars().count());
            clean = crate::text::truncate(clean, keep);
            break;
        }
    }
    clean.trim_end_matches([' ', ',', '.', '-']).to_owned()
}

pub fn institution_from_account_names(names: &[String]) -> Option<Institution> {
    let usable: Vec<&str> = names.iter().map(|n| n.trim()).filter(|n| !n.is_empty()).collect();
    if let Some(hit) = usable.iter().find_map(|n| find_brand(n)) {
        return Some(Institution { name: hit.name.to_owned(), color: Some(hit.color) });
    }
    let name = clean_legal_name(usable.first()?);
    (!name.is_empty()).then_some(Institution { name, color: None })
}

/// Connectors that proxy other banks, matched by name because ids differ per environment.
pub fn is_aggregator(connector_name: &str) -> bool {
    fold(connector_name).split_whitespace().collect::<String>() == "meupluggy"
}

/// How a connection is presented everywhere.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branding {
    pub label: String,
    pub image_url: Option<String>,
    pub color: Option<String>,
    /// Aggregator the data comes through, if any.
    pub via: Option<String>,
}

pub fn connection_brand(
    connector_name: &str,
    image_url: Option<&str>,
    color: Option<&str>,
    display_name: Option<&str>,
) -> Branding {
    let nickname = display_name.map(str::trim).filter(|n| !n.is_empty());
    if let Some(name) = nickname.filter(|_| is_aggregator(connector_name)) {
        return Branding {
            label: name.to_owned(),
            image_url: None,
            color: find_brand(name).map(|b| b.color).or(color).map(String::from),
            via: Some(connector_name.to_owned()),
        };
    }
    Branding {
        label: nickname.unwrap_or(connector_name).to_owned(),
        image_url: image_url.map(String::from),
        color: color.map(String::from),
        via: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn from(names: &[&str]) -> Option<(String, Option<&'static str>)> {
        let names: Vec<String> = names.iter().map(|n| (*n).to_owned()).collect();
        institution_from_account_names(&names).map(|i| (i.name, i.color))
    }

    #[test]
    fn recognizes_the_bank_behind_legal_names() {
        for (raw, expected) in [
            ("Nu Pagamentos S.A. - Instituição de Pagamento", "Nubank"),
            ("Banco Inter S.A.", "Inter"),
            ("Inter", "Inter"),
            ("BANCO C6 S.A.", "C6 Bank"),
            ("Itaú Unibanco S.A.", "Itaú"),
            ("Mercado Pago IP", "Mercado Pago"),
        ] {
            assert_eq!(from(&[raw]).unwrap().0, expected, "{raw}");
        }
        assert_eq!(from(&["Conta Corrente", "Cartão Nubank Mastercard"]).unwrap().1, Some("#820ad1"));
    }

    #[test]
    fn falls_back_to_a_clean_legal_name() {
        assert_eq!(from(&["Cooperativa Exemplo Ltda - Conta Pagamento"]), Some(("Cooperativa Exemplo".into(), None)));
        assert_eq!(from(&["Banco Fictício S.A. (Conta Corrente)"]), Some(("Banco Fictício".into(), None)));
        assert_eq!(from(&["Internacional Banco S.A."]).unwrap().0, "Internacional Banco");
        assert_eq!(from(&[]), None);
        assert_eq!(from(&["  "]), None);
    }

    #[test]
    fn aggregators_show_the_real_bank() {
        let meu = |nick| connection_brand("MeuPluggy", Some("https://cdn/meu.svg"), Some("#ef294b"), nick);
        let named = meu(Some("Nubank"));
        assert_eq!((named.color.as_deref(), named.via.as_deref()), (Some("#820ad1"), Some("MeuPluggy")));
        assert_eq!(named.image_url, None);
        assert_eq!((meu(None).label.as_str(), meu(None).image_url.is_some()), ("MeuPluggy", true));
        assert!(is_aggregator("Meu Pluggy") && !is_aggregator("Pluggy Bank"));
    }

    #[test]
    fn a_nickname_replaces_only_the_label_of_a_direct_connector() {
        let b = connection_brand("Itaú", Some("https://cdn/itau.svg"), Some("#ec7000"), Some("Itaú PJ"));
        assert_eq!((b.label.as_str(), b.via, b.image_url.is_some()), ("Itaú PJ", None, true));
    }
}
