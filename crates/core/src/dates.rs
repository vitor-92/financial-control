//! Calendar helpers. A date is an ISO `YYYY-MM-DD` string in the user's Brazilian calendar and a
//! month is `YYYY-MM`. Strings sort chronologically and have no time zone to get wrong.

use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{Span, Timestamp};

pub const APP_TIME_ZONE: &str = "America/Sao_Paulo";

fn zone() -> TimeZone {
    // The database is bundled with the binary; UTC-3 is the current offset if it ever is not.
    TimeZone::get(APP_TIME_ZONE).unwrap_or_else(|_| TimeZone::fixed(jiff::tz::offset(-3)))
}

/// API timestamp to the local calendar date. Pluggy sends date-only values as midnight UTC;
/// shifting those to São Paulo would land on the previous day, so they are taken as pure dates.
pub fn to_local_date(input: &str) -> Option<String> {
    if input.len() == 10 {
        return is_date(input).then(|| input.to_owned());
    }
    let at: Timestamp = input.parse().ok()?;
    let utc = at.to_zoned(TimeZone::UTC);
    if utc.time() == jiff::civil::Time::midnight() {
        return Some(utc.date().to_string());
    }
    Some(local_date(at))
}

pub fn local_date(at: Timestamp) -> String {
    at.to_zoned(zone()).date().to_string()
}

pub fn is_date(text: &str) -> bool {
    text.len() == 10 && text.parse::<Date>().is_ok()
}

pub fn is_month(text: &str) -> bool {
    text.len() == 7 && is_date(&format!("{text}-01"))
}

pub fn month_of(date: &str) -> &str {
    date.get(..7).unwrap_or(date)
}

fn civil(date: &str) -> Date {
    date.parse().unwrap_or(Date::constant(1970, 1, 1))
}

fn month_index(month: &str) -> i32 {
    let first = civil(&format!("{month}-01"));
    i32::from(first.year()) * 12 + i32::from(first.month()) - 1
}

pub fn day_of(date: &str) -> i64 {
    i64::from(civil(date).day())
}

pub fn days_in_month(month: &str) -> i64 {
    i64::from(civil(&format!("{month}-01")).days_in_month())
}

pub fn add_months(month: &str, delta: i32) -> String {
    let index = month_index(month) + delta;
    format!("{:04}-{:02}", index.div_euclid(12), index.rem_euclid(12) + 1)
}

pub struct MonthRange {
    pub start: String,
    pub end: String,
}

pub fn month_range(month: &str) -> MonthRange {
    MonthRange { start: format!("{month}-01"), end: format!("{month}-{:02}", days_in_month(month)) }
}

/// Every month from `from` to `to`, inclusive.
pub fn months_between(from: &str, to: &str) -> Vec<String> {
    (0..=month_index(to) - month_index(from)).map(|i| add_months(from, i)).collect()
}

pub fn add_days(date: &str, delta: i64) -> String {
    civil(date).saturating_add(Span::new().days(delta)).to_string()
}

/// `a - b` in days.
pub fn diff_days(a: &str, b: &str) -> i64 {
    civil(b).until(civil(a)).map_or(0, |span| i64::from(span.get_days()))
}

/// Whole months from `from` until `to`; a partial month rounds up, never below zero.
pub fn months_until(from: &str, to: &str) -> i64 {
    let mut months = month_index(month_of(to)) - month_index(month_of(from));
    if day_of(to) > day_of(from) {
        months += 1;
    }
    i64::from(months.max(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn midnight_utc_is_a_pure_date() {
        assert_eq!(to_local_date("2026-03-05T00:00:00.000Z").as_deref(), Some("2026-03-05"));
        assert_eq!(to_local_date("2026-03-05").as_deref(), Some("2026-03-05"));
    }

    #[test]
    fn real_timestamps_convert_to_sao_paulo() {
        assert_eq!(to_local_date("2026-03-05T02:30:00.000Z").as_deref(), Some("2026-03-04"));
        assert_eq!(to_local_date("2026-03-05T15:00:00.000Z").as_deref(), Some("2026-03-05"));
        // Daylight saving time was still in force: UTC-2.
        assert_eq!(to_local_date("2018-12-05T02:30:00.000Z").as_deref(), Some("2018-12-05"));
        assert_eq!(to_local_date("ontem"), None);
    }

    #[test]
    fn month_math_crosses_years() {
        assert_eq!(add_months("2026-11", 3), "2027-02");
        assert_eq!(add_months("2026-01", -1), "2025-12");
        assert_eq!(days_in_month("2028-02"), 29);
        assert_eq!(days_in_month("2026-02"), 28);
        assert_eq!(months_between("2026-11", "2027-01"), ["2026-11", "2026-12", "2027-01"]);
        assert!(months_between("2027-01", "2026-11").is_empty());
        let range = month_range("2026-02");
        assert_eq!((range.start.as_str(), range.end.as_str()), ("2026-02-01", "2026-02-28"));
    }

    #[test]
    fn day_math() {
        assert_eq!(add_days("2026-01-01", -1), "2025-12-31");
        assert_eq!(diff_days("2026-03-01", "2026-02-01"), 28);
        assert_eq!(diff_days("2026-02-01", "2027-02-01"), -365);
    }

    #[test]
    fn months_until_rounds_partial_months_up() {
        assert_eq!(months_until("2026-01-15", "2026-07-15"), 6);
        assert_eq!(months_until("2026-01-15", "2026-07-20"), 7);
        assert_eq!(months_until("2026-08-01", "2026-07-01"), 0);
    }

    #[test]
    fn validates_shapes() {
        assert!(is_date("2028-02-29") && !is_date("2026-02-29") && !is_date("2026-2-1"));
        assert!(is_month("2026-12") && !is_month("2026-13") && !is_month("2026-1"));
    }
}
