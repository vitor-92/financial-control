//! Application layer: use cases over the encrypted database. The window (Tauri) and the MCP server
//! are thin adapters over these same functions, so they never disagree about a number.

pub mod backup;
pub mod clock;
pub mod db;
pub mod error;
pub mod vault;

pub use error::{Error, Result};
