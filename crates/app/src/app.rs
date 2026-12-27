//! A profile: the encrypted database, its keys, and everything about this computer that must not
//! travel inside a backup (credentials, backup folder).

use crate::accounts;
use crate::assistant;
use crate::backup::{self, Schedule};
use crate::categories;
use crate::claude::{Api, ClaudeCode, Interpreter};
use crate::clock::now_iso;
use crate::db::{Db, Key, row_counts};
use crate::error::{Result, invalid};
use crate::models::Trigger;
use crate::pluggy::{Access, Client};
use crate::sync::{SyncReport, sync};
use crate::vault::{self, Keys, write_atomically};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::SystemTime;

const DATABASE: &str = "finance.db";
const BANK_SECRET: &str = "bank.dpapi";
const ASSISTANT_SECRET: &str = "assistant.dpapi";
const BACKUP_STATUS: &str = "backup.json";
/// Automatic copies kept inside the profile (before updates and restores).
const LOCAL_BACKUPS: usize = 10;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BankConfig {
    pub access: Access,
    /// Show Pluggy's test institutions.
    pub include_sandbox: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(tag = "provider", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum AssistantConfig {
    #[default]
    ClaudeCode,
    Api {
        key: String,
    },
    Off,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BackupStatus {
    pub schedule: Schedule,
    pub last_success_at: Option<String>,
    pub last_error: Option<String>,
}

struct Bank {
    client: Client,
    include_sandbox: bool,
}

pub struct App {
    profile: PathBuf,
    pub db: Db,
    keys: Mutex<Keys>,
    bank: Mutex<Option<Arc<Bank>>>,
    /// Held by what must not overlap: sync, restore, disconnecting a bank.
    busy: Mutex<()>,
    /// Held while `backup.json` is read and rewritten.
    status: Mutex<()>,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Where the profile lives for the current user.
pub fn default_profile() -> Result<PathBuf> {
    if let Some(custom) = std::env::var_os("FINANCAS_PROFILE") {
        return Ok(PathBuf::from(custom));
    }
    match std::env::var_os("LOCALAPPDATA") {
        Some(base) => Ok(PathBuf::from(base).join("FinancasDados")),
        None => invalid("Não encontrei a pasta de dados do Windows (LOCALAPPDATA)."),
    }
}

impl App {
    pub fn open(profile: &Path) -> Result<Self> {
        std::fs::create_dir_all(profile)?;
        let path = profile.join(DATABASE);
        let keys = Keys::load_or_create(profile, path.exists())?;
        let db = Db::open(&path, &keys.database, |conn| local_backup(profile, conn, &keys.backup))?;
        // Unusable credentials must not keep the user from their data: they can be typed again.
        let bank = load_json(profile, BANK_SECRET).ok().flatten().and_then(|config| connect(config).ok());
        Ok(Self {
            profile: profile.to_owned(),
            db,
            keys: Mutex::new(keys),
            bank: Mutex::new(bank),
            busy: Mutex::new(()),
            status: Mutex::new(()),
        })
    }

    /// For a profile whose keys were lost: sets the unreadable database aside (never deletes it)
    /// and starts an empty one, into which a backup can be restored. Credentials sealed by the same
    /// lost Windows account go with it, and so does the schedule: it would fill the backup folder
    /// with copies of an empty profile.
    pub fn start_over(profile: &Path) -> Result<Self> {
        let aside = profile.join(format!("inacessivel-{}", now_iso().replace([':', '.'], "-")));
        std::fs::create_dir_all(&aside)?;
        for name in
            [DATABASE, "finance.db-wal", "finance.db-shm", "keys.dpapi", BANK_SECRET, ASSISTANT_SECRET, BACKUP_STATUS]
        {
            let file = profile.join(name);
            if file.exists() {
                std::fs::rename(&file, aside.join(name))?;
            }
        }
        Self::open(profile)
    }

    // ---- banks

    /// `None` also when it cannot be read any more.
    pub fn bank_config(&self) -> Option<BankConfig> {
        load_json(&self.profile, BANK_SECRET).ok().flatten()
    }

    /// Checks the credentials with the service before keeping them.
    pub fn set_bank(&self, config: Option<BankConfig>) -> Result<()> {
        let bank = match config {
            None => {
                remove(&self.profile.join(BANK_SECRET))?;
                None
            }
            Some(config) => {
                let bank = connect(config.clone())?;
                bank.client.connectors(false)?;
                save_json(&self.profile, BANK_SECRET, &config)?;
                Some(bank)
            }
        };
        *locked(&self.bank) = bank;
        Ok(())
    }

    fn bank(&self) -> Result<Arc<Bank>> {
        match locked(&self.bank).clone() {
            Some(bank) => Ok(bank),
            None => invalid("Configure o Open Finance em Configurações para conectar bancos."),
        }
    }

    /// Runs with the Pluggy client; the flag tells whether test institutions are shown.
    pub fn with_bank<T>(&self, run: impl FnOnce(&Client, bool) -> Result<T>) -> Result<T> {
        let bank = self.bank()?;
        run(&bank.client, bank.include_sandbox)
    }

    pub fn sync(&self, trigger: Trigger, only: Option<&[String]>) -> Result<SyncReport> {
        let bank = self.bank()?;
        let _busy = self.exclusive()?;
        sync(&self.db, &bank.client, trigger, only)
    }

    /// Disconnects a bank and deletes its data here. Returns whether the consent was revoked too:
    /// that is best effort, as it may already be gone on the other side or there is no internet.
    pub fn remove_connection(&self, id: &str) -> Result<bool> {
        let _busy = self.exclusive()?;
        let revoked = self.with_bank(|client, _| client.delete_item(id)).is_ok();
        self.db.write(|t| accounts::remove_connection(t, id, revoked))?;
        Ok(revoked)
    }

    fn exclusive(&self) -> Result<MutexGuard<'_, ()>> {
        match self.busy.try_lock() {
            Ok(guard) => Ok(guard),
            Err(std::sync::TryLockError::Poisoned(e)) => Ok(e.into_inner()),
            Err(std::sync::TryLockError::WouldBlock) => {
                invalid("Já há uma sincronização ou outra mudança em andamento. Aguarde terminar.")
            }
        }
    }

    // ---- assistant

    pub fn assistant_config(&self) -> AssistantConfig {
        load_json(&self.profile, ASSISTANT_SECRET).ok().flatten().unwrap_or_default()
    }

    pub fn set_assistant(&self, config: &AssistantConfig) -> Result<()> {
        if matches!(config, AssistantConfig::Api { key } if key.trim().is_empty()) {
            return invalid("Informe a chave da API da Anthropic.");
        }
        save_json(&self.profile, ASSISTANT_SECRET, config)
    }

    pub fn assistant_ready(&self) -> bool {
        match self.assistant_config() {
            AssistantConfig::ClaudeCode => ClaudeCode::find().is_some(),
            AssistantConfig::Api { .. } => true,
            AssistantConfig::Off => false,
        }
    }

    /// Only the sentence and the categories leave the computer.
    pub fn interpret(&self, instruction: &str) -> Result<assistant::Plan> {
        let instruction = assistant::check_instruction(instruction)?;
        let interpreter: Box<dyn Interpreter> = match self.assistant_config() {
            AssistantConfig::Api { key } => Box::new(Api::new(key)),
            AssistantConfig::ClaudeCode => match ClaudeCode::find() {
                Some(claude) => Box::new(claude),
                None => {
                    return invalid("Não encontrei o Claude Code neste computador. Instale-o ou use uma chave de API.");
                }
            },
            AssistantConfig::Off => return invalid("O assistente está desligado em Configurações."),
        };
        let answer = interpreter.interpret(instruction, &self.db.read(assistant::catalog)?)?;
        self.db.read(|conn| assistant::plan(conn, &answer))
    }

    // ---- backups

    pub fn recovery_key(&self) -> String {
        vault::format_key(&locked(&self.keys).backup).to_string()
    }

    fn backup_key(&self) -> Key {
        locked(&self.keys).backup.clone()
    }

    pub fn backup_status(&self) -> BackupStatus {
        let text = std::fs::read(self.profile.join(BACKUP_STATUS)).unwrap_or_default();
        serde_json::from_slice(&text).unwrap_or_default()
    }

    /// Changes only what `change` touches: the schedule may be edited while a backup runs.
    fn update_status(&self, change: impl FnOnce(&mut BackupStatus)) -> Result<()> {
        let _status = locked(&self.status);
        let mut status = self.backup_status();
        change(&mut status);
        let text = serde_json::to_vec_pretty(&status).expect("plain data");
        write_atomically(&self.profile.join(BACKUP_STATUS), &text)
    }

    pub fn set_schedule(&self, schedule: Schedule) -> Result<()> {
        if let Some(folder) = &schedule.folder {
            let folder = Path::new(folder);
            if !folder.is_absolute() || !folder.is_dir() {
                return invalid("Escolha uma pasta existente para os backups.");
            }
        }
        if schedule.every_days > 90 || !(1..=365).contains(&schedule.keep) {
            return invalid("Frequência ou quantidade de backups inválida.");
        }
        self.update_status(|status| {
            status.schedule = schedule;
            status.last_error = None;
        })
    }

    pub fn local_backups(&self) -> PathBuf {
        self.profile.join("backups")
    }

    /// Backup to the chosen folder, recording the outcome.
    pub fn backup_now(&self) -> Result<PathBuf> {
        let Schedule { folder, keep, .. } = self.backup_status().schedule;
        let Some(folder) = folder.map(PathBuf::from) else {
            return invalid("Escolha antes a pasta dos backups.");
        };
        let key = self.backup_key();
        let result = self.db.read(|conn| backup::create(conn, &folder, &key));
        if result.is_ok() {
            backup::prune(&folder, keep as usize, &key);
        }
        self.update_status(|status| {
            if result.is_ok() {
                status.last_success_at = Some(now_iso());
            }
            status.last_error = result.as_ref().err().map(ToString::to_string);
        })?;
        result
    }

    /// Called when the app opens and every hour. A failure is recorded and shown, not raised.
    pub fn run_schedule(&self) -> Result<()> {
        let due = self.backup_status().schedule.is_due(SystemTime::now(), &self.backup_key());
        if due && self.has_data()? {
            // The outcome, good or bad, is in the status.
            let _ = self.backup_now();
        }
        Ok(())
    }

    /// Copy inside the profile, before something risky such as an update.
    pub fn safety_backup(&self) -> Result<()> {
        let key = self.backup_key();
        self.db.read(|conn| local_backup(&self.profile, conn, &key))
    }

    /// Anything the user would miss, edited categories and settings included.
    pub fn has_data(&self) -> Result<bool> {
        let user_tables = ["connections", "accounts", "rules", "budgets", "goals", "settings"];
        let counts = self.db.read(row_counts)?;
        Ok(counts.iter().any(|(table, rows)| user_tables.contains(table) && *rows > 0)
            || self.db.read(categories::customized)?)
    }

    pub fn open_backup(&self, path: &Path, key: Option<&str>) -> Result<(Connection, Option<Key>)> {
        let typed = key.filter(|k| !k.trim().is_empty()).map(vault::parse_key).transpose()?;
        let source = backup::open(path, typed.as_ref().unwrap_or(&self.backup_key()))?;
        Ok((source, typed))
    }

    pub fn restore(&self, path: &Path, key: Option<&str>, replace: bool) -> Result<()> {
        let (source, typed) = self.open_backup(path, key)?;
        // The key just typed is one the user has written down, so it is the one to go on with, also
        // for the copy taken now. The profile's own key may never have been seen by anyone.
        self.replace_data(&source, replace, typed.as_ref())?;
        if let Some(typed) = typed {
            let mut keys = locked(&self.keys);
            keys.backup = typed;
            keys.save(&self.profile)?;
        }
        Ok(())
    }

    /// Imports the database file of the web version.
    pub fn import_web_database(&self, path: &Path, replace: bool) -> Result<()> {
        self.replace_data(&backup::open_web_database(path)?, replace, None)
    }

    fn replace_data(&self, source: &Connection, replace: bool, key: Option<&Key>) -> Result<()> {
        let _busy = self.exclusive()?;
        if self.has_data()? {
            if !replace {
                return invalid("Este perfil já tem dados. Confirme que quer substituí-los.");
            }
            let key = key.cloned().unwrap_or_else(|| self.backup_key());
            self.db.read(|conn| local_backup(&self.profile, conn, &key))?;
        }
        backup::restore(&self.db, source)
    }
}

fn local_backup(profile: &Path, conn: &Connection, key: &Key) -> Result<()> {
    let folder = profile.join("backups");
    std::fs::create_dir_all(&folder)?;
    backup::create(conn, &folder, key)?;
    backup::prune(&folder, LOCAL_BACKUPS, key);
    Ok(())
}

fn connect(config: BankConfig) -> Result<Arc<Bank>> {
    Ok(Arc::new(Bank { client: Client::new(config.access)?, include_sandbox: config.include_sandbox }))
}

fn load_json<T: serde::de::DeserializeOwned>(profile: &Path, name: &str) -> Result<Option<T>> {
    let Some(bytes) = vault::load(profile, name)? else { return Ok(None) };
    serde_json::from_slice(&bytes)
        .map(Some)
        .or_else(|_| invalid("Uma configuração protegida está danificada. Refaça-a."))
}

fn save_json(profile: &Path, name: &str, value: &impl Serialize) -> Result<()> {
    vault::save(profile, name, &zeroize::Zeroizing::new(serde_json::to_vec(value).expect("plain data")))
}

fn remove(path: &Path) -> Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}
