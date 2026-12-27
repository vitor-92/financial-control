//! Application layer: use cases over the encrypted database. The window (Tauri) and the MCP server
//! are thin adapters over these same functions, so they never disagree about a number.

pub mod accounts;
pub mod api;
pub mod app;
pub mod assistant;
pub mod backup;
pub mod budgets;
pub mod categories;
pub mod categorize;
pub mod claude;
pub mod clock;
pub mod db;
pub mod demo;
pub mod error;
pub mod goals;
pub mod insights;
#[cfg(test)]
mod insights_tests;
pub mod models;
pub mod pluggy;
pub mod rules;
pub mod scope;
pub mod settings;
pub mod statement;
pub mod sync;
pub mod transactions;
pub mod validate;
pub mod vault;

pub use app::App;
pub use error::{Error, Result};
