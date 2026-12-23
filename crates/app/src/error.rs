use std::fmt;

pub type Result<T> = std::result::Result<T, Error>;

/// Every message ends up on the user's screen, so it is pt-BR and never carries financial data.
#[derive(Debug)]
pub enum Error {
    /// The request cannot be done as asked; the text says what to change.
    Invalid(String),
    Database(rusqlite::Error),
    Io(std::io::Error),
}

pub fn invalid<T>(message: impl Into<String>) -> Result<T> {
    Err(Error::Invalid(message.into()))
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid(message) => f.write_str(message),
            Self::Database(rusqlite::Error::SqliteFailure(e, _)) if e.code == rusqlite::ErrorCode::NotADatabase => {
                f.write_str("Não foi possível abrir o banco: a chave deste computador não corresponde ao arquivo.")
            }
            Self::Database(rusqlite::Error::SqliteFailure(e, _)) if e.code == rusqlite::ErrorCode::DatabaseBusy => {
                f.write_str("O banco está ocupado por outra operação. Tente de novo em instantes.")
            }
            // The SQLite message can quote values, so only the kind of failure is shown.
            Self::Database(rusqlite::Error::SqliteFailure(e, _)) => write!(f, "Falha no banco local ({:?}).", e.code),
            Self::Database(_) => f.write_str("Falha no banco local."),
            Self::Io(e) => write!(f, "Falha ao acessar o arquivo ({}).", e.kind()),
        }
    }
}

impl std::error::Error for Error {}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Self::Database(e)
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e)
    }
}
