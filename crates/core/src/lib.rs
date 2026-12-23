//! Pure financial domain. No IO, no clock, no database: every function receives what it needs
//! (including `today`) and is deterministic. Money is `i64` cents; negative means money out.

pub mod budgets;
pub mod cashflow;
pub mod categories;
pub mod categorization_command;
pub mod connectors;
pub mod dates;
pub mod goals;
pub mod institutions;
pub mod money;
pub mod planner;
pub mod recurring;
pub mod rules;
pub mod scope;
pub mod text;

/// Declares a string-backed enum that serializes to (and is stored as) the given literals.
#[macro_export]
macro_rules! text_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident = $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, serde::Serialize, serde::Deserialize)]
        pub enum $name { $(#[serde(rename = $text)] $variant),+ }

        impl $name {
            pub const ALL: &'static [Self] = &[$(Self::$variant),+];

            pub const fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $text),+ }
            }

            pub fn parse(text: &str) -> Option<Self> {
                match text { $($text => Some(Self::$variant),)+ _ => None }
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(self.as_str())
            }
        }
    };
}
