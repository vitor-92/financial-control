//! Encrypted backups, compatible with the files made by the first desktop version:
//!
//! `ORCAFIN` + version byte (1) + 12-byte nonce + AES-256-GCM(SQLite image) + 16-byte tag. The
//! header is authenticated too. The key is the profile's recovery key, never the database key.

use crate::clock::now_iso;
use crate::db::{self, Db, Key};
use crate::error::{Error, Result, invalid};
use crate::vault::write_atomically;
use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use zeroize::Zeroizing;

const MAGIC: &[u8; 8] = b"ORCAFIN\x01";
const HEADER: usize = MAGIC.len() + 12;
const TAG: usize = 16;
const LIMIT: usize = 256 * 1024 * 1024;
const EXTENSION: &str = "orcabackup";
const PREFIX: &str = "financas-";

fn cipher(key: &Key) -> Aes256Gcm {
    Aes256Gcm::new(key.as_slice().into())
}

fn seal(image: &[u8], key: &Key) -> Result<Vec<u8>> {
    if image.len() > LIMIT {
        return invalid("O banco passa de 256 MiB, o limite de um backup.");
    }
    let mut out = Vec::with_capacity(HEADER + image.len() + TAG);
    out.extend_from_slice(MAGIC);
    out.resize(HEADER, 0);
    getrandom::fill(&mut out[MAGIC.len()..])
        .map_err(|_| Error::Invalid("O Windows não gerou números aleatórios.".into()))?;
    let sealed = cipher(key)
        .encrypt(Nonce::from_slice(&out[MAGIC.len()..]), Payload { msg: image, aad: &out })
        .map_err(|_| Error::Invalid("Falha ao criptografar o backup.".into()))?;
    out.extend_from_slice(&sealed);
    Ok(out)
}

fn unseal(file: &[u8], key: &Key) -> Result<Zeroizing<Vec<u8>>> {
    if file.len() <= HEADER + TAG || file.len() > HEADER + LIMIT + TAG || !file.starts_with(&MAGIC[..7]) {
        return invalid("Este arquivo não é um backup do Finanças.");
    }
    if !file.starts_with(MAGIC) {
        return invalid("Versão de backup não reconhecida. Atualize o Finanças.");
    }
    let (header, sealed) = file.split_at(HEADER);
    cipher(key)
        .decrypt(Nonce::from_slice(&header[MAGIC.len()..]), Payload { msg: sealed, aad: header })
        .map(Zeroizing::new)
        .map_err(|_| Error::Invalid("Chave incorreta ou backup alterado.".into()))
}

/// Opens and fully validates a backup in memory.
pub fn open(path: &Path, key: &Key) -> Result<Connection> {
    db::open_image(unseal(&read_limited(path)?, key)?)
}

fn read_limited(path: &Path) -> Result<Vec<u8>> {
    if std::fs::metadata(path)?.len() > (HEADER + LIMIT + TAG) as u64 {
        return invalid("O arquivo é grande demais para ser um backup do Finanças.");
    }
    Ok(std::fs::read(path)?)
}

/// Names whose key opens a file, so that cleaning up never touches backups made with another one
/// (another computer, or this one before starting over). Reveals nothing about the key.
fn key_id(key: &Key) -> String {
    let digest = Sha256::new().chain_update(b"financas-backup-id").chain_update(key.as_slice()).finalize();
    digest[..4].iter().map(|b| format!("{b:02x}")).collect()
}

/// Writes a new backup into `folder` and reads it back before reporting success.
pub fn create(conn: &Connection, folder: &Path, key: &Key) -> Result<PathBuf> {
    if !folder.is_absolute() || !folder.is_dir() {
        return invalid("A pasta de backup não está disponível. Conecte o disco ou escolha outra pasta.");
    }
    let sealed = seal(&db::export_image(conn)?, key)?;
    let stamp = now_iso().replace([':', '.'], "-");
    let path = folder.join(format!("{PREFIX}{stamp}-{}.{EXTENSION}", key_id(key)));
    write_atomically(&path, &sealed)?;
    let expected = db::row_counts(conn)?;
    let verified = open(&path, key).and_then(|copy| db::row_counts(&copy));
    if verified.is_ok_and(|counts| counts == expected) {
        return Ok(path);
    }
    std::fs::remove_file(&path)?;
    invalid("O backup gravado não passou na conferência. Verifique o disco e tente de novo.")
}

/// Replaces the profile's data with a backup's, or with a database file of the web version.
pub fn restore(db: &Db, source: &Connection) -> Result<()> {
    db::replace_all(db, source)
}

/// Opens the unencrypted database of the web (Node) version.
pub fn open_web_database(path: &Path) -> Result<Connection> {
    let wal = PathBuf::from(format!("{}-wal", path.display()));
    if std::fs::metadata(&wal).is_ok_and(|m| m.len() > 0) {
        return invalid("O banco ainda está em uso. Feche o aplicativo web e gere uma cópia antes de importar.");
    }
    db::open_image(Zeroizing::new(read_limited(path)?))
}

fn is_ours(path: &Path) -> bool {
    path.extension().is_some_and(|e| e == EXTENSION)
        && path.file_name().is_some_and(|n| n.to_string_lossy().starts_with(PREFIX))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFile {
    pub path: String,
    pub name: String,
    pub bytes: u64,
}

/// Backups in a folder, newest first (the name starts with the date).
pub fn list(folder: &Path) -> Vec<BackupFile> {
    let mut files: Vec<BackupFile> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| is_ours(&e.path()))
        .map(|e| BackupFile {
            path: e.path().display().to_string(),
            name: e.file_name().to_string_lossy().into_owned(),
            bytes: e.metadata().map_or(0, |m| m.len()),
        })
        .collect();
    files.sort_by(|a, b| b.name.cmp(&a.name));
    files
}

/// Backups in a folder that this key opens, newest first.
fn list_own(folder: &Path, key: &Key) -> impl Iterator<Item = BackupFile> {
    let ending = format!("-{}.{EXTENSION}", key_id(key));
    list(folder).into_iter().filter(move |f| f.name.ends_with(&ending))
}

/// Deletes the oldest backups beyond `keep`, only among those made with this key.
pub fn prune(folder: &Path, keep: usize, key: &Key) {
    for old in list_own(folder, key).skip(keep.max(1)) {
        // A file that cannot be deleted now is retried after the next backup.
        let _ = std::fs::remove_file(old.path);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Schedule {
    pub folder: Option<String>,
    /// Days between automatic backups; 0 turns them off.
    pub every_days: u32,
    pub keep: u32,
}

impl Default for Schedule {
    fn default() -> Self {
        Self { folder: None, every_days: 1, keep: 10 }
    }
}

impl Schedule {
    /// Whether an automatic backup is due, judged by the newest of our files actually in the folder.
    pub fn is_due(&self, now: SystemTime, key: &Key) -> bool {
        let Some(folder) = self.folder.as_deref().filter(|_| self.every_days > 0) else { return false };
        let period = Duration::from_secs(u64::from(self.every_days) * 86_400);
        let newest = list_own(Path::new(folder), key).next();
        let newest = newest.and_then(|f| std::fs::metadata(&f.path).ok()?.modified().ok());
        newest.is_none_or(|at| now.duration_since(at).is_ok_and(|age| age >= period))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(byte: u8) -> Key {
        Zeroizing::new([byte; 32])
    }

    fn sample() -> Db {
        let db = Db::in_memory().unwrap();
        db.write(|t| {
            t.execute_batch(
                "INSERT INTO accounts (id, source, type, name, balance_cents) VALUES ('a', 'manual', 'CASH', 'Carteira', 26459);
                 INSERT INTO transactions (id, account_id, date, description, amount_cents, category_id)
                 VALUES ('t', 'a', '2026-04-03', 'Mercado fictício', -1205, 'mercado');",
            )?;
            Ok(())
        })
        .unwrap();
        db
    }

    fn description(conn: &Connection) -> String {
        conn.query_row("SELECT description FROM transactions", [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn restores_into_another_profile() {
        let dir = tempfile::tempdir().unwrap();
        let path = sample().read(|c| create(c, dir.path(), &key(7))).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert!(!bytes.windows(7).any(|w| w == b"Mercado"));

        let target = Db::in_memory().unwrap();
        restore(&target, &open(&path, &key(7)).unwrap()).unwrap();
        assert_eq!(target.read(|c| Ok(description(c))).unwrap(), "Mercado fictício");
    }

    #[test]
    fn refuses_wrong_keys_tampering_and_unknown_versions() {
        let dir = tempfile::tempdir().unwrap();
        let path = sample().read(|c| create(c, dir.path(), &key(7))).unwrap();
        assert!(open(&path, &key(8)).unwrap_err().to_string().contains("Chave incorreta"));
        let original = std::fs::read(&path).unwrap();
        for (index, message) in [(10, "alterado"), (HEADER + 5, "alterado"), (7, "Versão"), (0, "não é um backup")] {
            let mut bytes = original.clone();
            bytes[index] ^= 0x40;
            std::fs::write(&path, bytes).unwrap();
            let error = open(&path, &key(7)).unwrap_err().to_string();
            assert!(error.contains(message), "{index}: {error}");
        }
    }

    #[test]
    fn an_unavailable_folder_is_reported_and_leaves_nothing_behind() {
        let dir = tempfile::tempdir().unwrap();
        let gone = dir.path().join("pendrive");
        assert!(sample().read(|c| create(c, &gone, &key(1))).unwrap_err().to_string().contains("não está disponível"));
        assert!(!gone.exists());
    }

    #[test]
    fn prune_keeps_the_newest_and_never_touches_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let (ours, theirs) = (key_id(&key(1)), key_id(&key(2)));
        let name = |month: u8, id: &str| format!("financas-2026-0{month}-{id}.orcabackup");
        let others =
            ["fotos.zip".into(), "outro.orcabackup".into(), "financas-2020.orcabackup".into(), name(0, &theirs)];
        for file in (1..=3).map(|m| name(m, &ours)).chain(others.clone()) {
            std::fs::write(dir.path().join(file), "x").unwrap();
        }
        prune(dir.path(), 2, &key(1));
        let names: Vec<_> = list_own(dir.path(), &key(1)).map(|f| f.name).collect();
        assert_eq!(names, [name(3, &ours), name(2, &ours)]);
        prune(dir.path(), 0, &key(1));
        assert_eq!(list_own(dir.path(), &key(1)).count(), 1);
        assert!(others.iter().all(|f| dir.path().join(f).exists()));
    }

    #[test]
    fn schedule_follows_the_newest_file() {
        let dir = tempfile::tempdir().unwrap();
        let daily = Schedule { folder: Some(dir.path().display().to_string()), ..Schedule::default() };
        let now = SystemTime::now();
        assert!(daily.is_due(now, &key(1)));
        sample().read(|c| create(c, dir.path(), &key(1))).unwrap();
        assert!(!daily.is_due(now, &key(1)));
        assert!(daily.is_due(now + Duration::from_secs(2 * 86_400), &key(1)));
        assert!(!Schedule { every_days: 0, ..daily }.is_due(now, &key(1)));
        assert!(!Schedule::default().is_due(now, &key(1)));
    }

    #[test]
    fn imports_the_web_database_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("finance.db");
        std::fs::write(&path, sample().read(db::export_image).unwrap().as_slice()).unwrap();
        assert_eq!(description(&open_web_database(&path).unwrap()), "Mercado fictício");
        std::fs::write(dir.path().join("finance.db-wal"), "pendente").unwrap();
        assert!(open_web_database(&path).unwrap_err().to_string().contains("em uso"));
    }
}
