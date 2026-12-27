//! Money primitives. All arithmetic happens on integer cents; floats only exist at the
//! boundaries (Pluggy payloads, model output) and are converted here. See ADR-0002.

pub type Cents = i64;

/// Largest amount a JSON number carries exactly (2^53 - 1), the limit shared with the UI.
pub const MAX_CENTS: Cents = 9_007_199_254_740_991;

/// Rounds half up (towards positive infinity).
pub fn round_half_up(value: f64) -> i64 {
    (value + 0.5).floor() as i64
}

/// Decimal amount (e.g. 12.345 from an API) to cents, half away from zero.
pub fn to_cents(amount: f64) -> Option<Cents> {
    if !amount.is_finite() {
        return None;
    }
    // Drop binary float noise (1.005 -> 100.49999...) before rounding.
    let scaled: f64 = format!("{:.6}", amount * 100.0).parse().ok()?;
    let rounded = scaled.round();
    (rounded.abs() <= MAX_CENTS as f64).then_some(rounded as Cents)
}

/// Parses pt-BR input ("1.234,56", "R$ 10", "-3,5") or a plain decimal ("1234.56").
pub fn parse_brl(input: &str) -> Option<Cents> {
    let trimmed: String = input.replace("R$", "").chars().filter(|c| !c.is_whitespace()).collect();
    let negative = trimmed.starts_with('-');
    let body = trimmed.strip_prefix(['-', '+']).unwrap_or(&trimmed);
    let normalized = if let Some((whole, decimals)) = body.split_once(',') {
        // "1,234.56" would silently become R$ 1,23.
        if whole.contains('.') && !is_grouped_integer(whole) {
            return None;
        }
        format!("{}.{decimals}", whole.replace('.', ""))
    } else if is_grouped_integer(body) {
        body.replace('.', "")
    } else {
        body.to_owned()
    };
    let (whole, fraction) = normalized.split_once('.').map_or((normalized.as_str(), None), |(w, f)| (w, Some(f)));
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || !fraction.is_none_or(digits) {
        return None;
    }
    let cents = to_cents(normalized.parse().ok()?)?;
    Some(if negative { -cents } else { cents })
}

/// "1.234" and "12.345.678" group thousands; "1234.56" does not.
fn is_grouped_integer(body: &str) -> bool {
    let mut groups = body.split('.');
    let first = groups.next().unwrap_or_default();
    let numeric = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    let mut rest = groups.peekable();
    rest.peek().is_some()
        && (1..=3).contains(&first.len())
        && numeric(first)
        && rest.all(|g| g.len() == 3 && numeric(g))
}

/// "R$ 1.234,56" with a non-breaking space, as pt-BR locales print it.
pub fn format_brl(cents: Cents) -> String {
    let abs = cents.unsigned_abs();
    let whole = (abs / 100).to_string();
    let mut grouped = String::with_capacity(whole.len() + whole.len() / 3);
    for (i, digit) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            grouped.push('.');
        }
        grouped.push(digit);
    }
    format!("{}R$\u{a0}{grouped},{:02}", if cents < 0 { "-" } else { "" }, abs % 100)
}

/// Splits `total` into `parts` shares that add up exactly (the remainder goes to the first ones).
pub fn allocate(total: Cents, parts: u32) -> Vec<Cents> {
    if parts == 0 {
        return Vec::new();
    }
    let base = total / Cents::from(parts);
    let mut remainder = total % Cents::from(parts);
    (0..parts)
        .map(|_| {
            let step = remainder.signum();
            remainder -= step;
            base + step
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn to_cents_rounds_float_noise() {
        assert_eq!(to_cents(1.005), Some(101));
        assert_eq!(to_cents(0.1 + 0.2), Some(30));
        assert_eq!(to_cents(-12.345), Some(-1235));
        assert_eq!(to_cents(19.99), Some(1999));
        assert_eq!(to_cents(f64::NAN), None);
        assert_eq!(to_cents(f64::INFINITY), None);
        assert_eq!(to_cents(1e300), None);
    }

    #[test]
    fn parse_brl_accepts_brazilian_and_plain_input() {
        for (input, cents) in [
            ("1.234,56", 123_456),
            ("R$ 10", 1000),
            ("-3,5", -350),
            ("1234.56", 123_456),
            ("1.234.567", 123_456_700),
            ("1.234", 123_400),
            ("0,01", 1),
        ] {
            assert_eq!(parse_brl(input), Some(cents), "{input}");
        }
        for garbage in ["abc", "", "1,2,3", "1,", "--1", "R$", "1,234.56", "1.234.56", "12.34,56"] {
            assert_eq!(parse_brl(garbage), None, "{garbage}");
        }
    }

    #[test]
    fn formats_in_pt_br() {
        assert_eq!(format_brl(123_456), "R$\u{a0}1.234,56");
        assert_eq!(format_brl(-100), "-R$\u{a0}1,00");
        assert_eq!(format_brl(0), "R$\u{a0}0,00");
        assert_eq!(format_brl(100_000_000), "R$\u{a0}1.000.000,00");
    }

    #[test]
    fn allocate_never_loses_cents() {
        assert_eq!(allocate(1000, 3), [334, 333, 333]);
        assert_eq!(allocate(-1000, 3).iter().sum::<Cents>(), -1000);
        assert!(allocate(1, 0).is_empty());
    }

    #[test]
    fn rounds_half_up_like_the_ui() {
        assert_eq!(round_half_up(2.5), 3);
        assert_eq!(round_half_up(-2.5), -2);
    }
}
