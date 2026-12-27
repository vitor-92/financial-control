//! Text normalization used for matching; never for display, except `prettify`.

use std::cmp::Ordering;
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

/// Lowercase without accents.
pub fn fold(input: &str) -> String {
    input.nfd().filter(|c| !is_combining_mark(*c)).flat_map(char::to_lowercase).collect()
}

/// Lowercase, no accents, single spaces.
pub fn normalize(input: &str) -> String {
    fold(input).split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Alphabetical order as a Brazilian reader expects: accents and case only break ties.
pub fn compare(a: &str, b: &str) -> Ordering {
    fold(a).cmp(&fold(b)).then_with(|| a.cmp(b))
}

const PAYMENT_WORDS: &[&str] = &[
    "pag",
    "pg",
    "pagto",
    "pagamento",
    "compra",
    "deb",
    "debito",
    "cred",
    "credito",
    "pix",
    "ted",
    "doc",
    "parc",
    "parcela",
    "int",
    "tar",
];
const PLACE_WORDS: &[&str] =
    &["curitiba", "br", "bra", "brasil", "ltda", "sa", "me", "eireli", "sao paulo", "rio de janeiro", "belo horizonte"];

/// Stable key for "the same merchant": "PAG*IFOOD 23/11 SAO PAULO" and "IFOOD *IFOOD" -> "ifood".
pub fn merchant_key(description: &str) -> String {
    let separated: String =
        normalize(description).chars().map(|c| if "*#/\\|_.,:;()[]-".contains(c) { ' ' } else { c }).collect();
    let words: Vec<&str> =
        separated.split_whitespace().filter(|w| !PAYMENT_WORDS.contains(w) && !is_reference(w)).collect();
    let mut unique: Vec<&str> = Vec::new();
    let mut i = 0;
    while i < words.len() {
        // Longest place name first, so "rio de janeiro" goes as a whole and "rio" alone stays.
        let place = (1..=3)
            .rev()
            .filter(|n| i + n <= words.len())
            .find(|n| PLACE_WORDS.contains(&words[i..i + n].join(" ").as_str()));
        if let Some(n) = place {
            i += n;
            continue;
        }
        if words[i].chars().count() > 1 && !unique.contains(&words[i]) {
            unique.push(words[i]);
        }
        i += 1;
    }
    unique.truncate(3);
    unique.join(" ")
}

/// Dates, ids and installments: digits optionally followed by letters ("12x", "2024").
fn is_reference(word: &str) -> bool {
    let rest = word.trim_start_matches(|c: char| c.is_ascii_digit());
    rest.len() < word.len() && rest.chars().all(|c| c.is_ascii_lowercase())
}

/// "IFOOD *RESTAURANTE" -> "Ifood Restaurante"; text that already has lowercase is respected.
pub fn prettify(input: &str) -> String {
    let cleaned = input.replace('*', " ").split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned != cleaned.to_uppercase() {
        return cleaned;
    }
    cleaned
        .to_lowercase()
        .split(' ')
        .map(|word| {
            let mut chars = word.chars();
            match chars.next() {
                Some(first) if word.chars().count() > 2 => first.to_uppercase().chain(chars).collect(),
                _ => word.to_owned(),
            }
        })
        .collect::<Vec<String>>()
        .join(" ")
}

/// First `max` characters, never splitting one.
pub fn truncate(text: &str, max: usize) -> &str {
    text.char_indices().nth(max).map_or(text, |(end, _)| &text[..end])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_for_matching() {
        assert_eq!(normalize("  Educação   &\tCURSOS "), "educacao & cursos");
    }

    #[test]
    fn merchant_key_ignores_noise() {
        assert_eq!(merchant_key("PAG*IFOOD 23/11 SAO PAULO"), "ifood");
        assert_eq!(merchant_key("IFOOD *IFOOD"), "ifood");
        assert_eq!(merchant_key("TED SALARIO ACME LTDA"), "salario acme");
        assert_eq!(merchant_key("Compra Rio de Janeiro Padaria Rio 12x"), "padaria rio");
        assert_eq!(merchant_key("02/10"), "");
    }

    #[test]
    fn prettify_only_touches_shouting() {
        assert_eq!(prettify("IFOOD *RESTAURANTE DE SP"), "Ifood Restaurante de sp");
        assert_eq!(prettify("Pix enviado  João"), "Pix enviado João");
        assert_eq!(prettify("AÇOUGUE ÉDEN"), "Açougue Éden");
    }

    #[test]
    fn compares_ignoring_accents() {
        assert_eq!(compare("Água", "banco"), Ordering::Less);
        assert_eq!(compare("Itaú", "itau x"), Ordering::Less);
    }

    #[test]
    fn truncate_respects_characters() {
        assert_eq!(truncate("ação", 3), "açã");
        assert_eq!(truncate("a", 3), "a");
    }
}
