//! Checks shared by the services. Messages are shown to the user.

use crate::error::{Result, invalid};
use finance_core::dates::is_date;
use finance_core::money::{Cents, MAX_CENTS};

/// Trimmed text with 1 to `max` characters.
pub fn required(value: &str, max: usize, what: &str) -> Result<String> {
    let value = value.trim();
    if value.is_empty() {
        return invalid(format!("Informe {what}."));
    }
    if value.chars().count() > max {
        return invalid(format!("Use até {max} caracteres em {what}."));
    }
    Ok(value.to_owned())
}

/// Blank becomes `None`.
pub fn optional(value: Option<&str>, max: usize, what: &str) -> Result<Option<String>> {
    match value.map(str::trim) {
        None | Some("") => Ok(None),
        Some(value) => required(value, max, what).map(Some),
    }
}

pub fn date(value: &str) -> Result<&str> {
    if is_date(value) { Ok(value) } else { invalid("Data inválida.") }
}

pub fn month(value: &str) -> Result<&str> {
    if finance_core::dates::is_month(value) { Ok(value) } else { invalid("Mês inválido.") }
}

pub fn positive(cents: Cents, what: &str) -> Result<Cents> {
    if (1..=MAX_CENTS).contains(&cents) { Ok(cents) } else { invalid(format!("{what} precisa ser maior que zero.")) }
}

pub fn color(value: &str) -> Result<&str> {
    let valid = value.len() == 7 && value.starts_with('#') && value[1..].bytes().all(|b| b.is_ascii_hexdigit());
    if valid { Ok(value) } else { invalid("Cor inválida.") }
}
