//! The only place that reads the clock.

use jiff::Timestamp;

/// Today in the app's (Brazilian) calendar.
pub fn today() -> String {
    finance_core::dates::local_date(Timestamp::now())
}

/// UTC timestamp with milliseconds, the format stored in the database.
pub fn now_iso() -> String {
    format!("{:.3}", Timestamp::now())
}
