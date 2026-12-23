//! Secrets at rest, sealed by Windows (DPAPI) for the current user. A copy of the profile folder
//! is useless in another account or computer; the recovery key exists for that case.

use crate::db::Key;
use crate::error::{Error, Result, invalid};
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

const KEYS_FILE: &str = "keys.dpapi";

/// Random keys of a profile: one for the live database, one for backups (the recovery key).
pub struct Keys {
    pub database: Key,
    pub backup: Key,
}

fn random_key() -> Result<Key> {
    let mut key = Zeroizing::new([0u8; 32]);
    getrandom::fill(key.as_mut()).map_err(|_| Error::Invalid("O Windows não gerou uma chave segura.".into()))?;
    Ok(key)
}

impl Keys {
    /// Loads the profile's keys, creating them for a new profile. Existing data without its keys
    /// is an error: generating new ones would lock the user out for good.
    pub fn load_or_create(profile: &Path, database_exists: bool) -> Result<Self> {
        if let Some(bytes) = load(profile, KEYS_FILE)? {
            let Some((database, backup)) = bytes.split_at_checked(32).filter(|(_, b)| b.len() == 32) else {
                return invalid("O arquivo de chaves do perfil está danificado.");
            };
            let mut keys = Self { database: Zeroizing::new([0; 32]), backup: Zeroizing::new([0; 32]) };
            keys.database.copy_from_slice(database);
            keys.backup.copy_from_slice(backup);
            return Ok(keys);
        }
        if database_exists {
            return invalid(
                "Há dados neste perfil, mas a chave deles não foi encontrada. Restaure um backup com a chave de recuperação.",
            );
        }
        let keys = Self { database: random_key()?, backup: random_key()? };
        keys.save(profile)?;
        Ok(keys)
    }

    pub fn save(&self, profile: &Path) -> Result<()> {
        let mut bytes = Zeroizing::new(Vec::with_capacity(64));
        bytes.extend_from_slice(self.database.as_ref());
        bytes.extend_from_slice(self.backup.as_ref());
        save(profile, KEYS_FILE, &bytes)
    }
}

/// Recovery key as printed in the kit: eight groups of eight hexadecimal digits.
pub fn format_key(key: &Key) -> Zeroizing<String> {
    let groups: Vec<String> = key.chunks(4).map(|c| c.iter().map(|b| format!("{b:02x}")).collect()).collect();
    Zeroizing::new(groups.join("-"))
}

/// Accepts the kit's format and the 64 plain digits used by the first version.
pub fn parse_key(text: &str) -> Result<Key> {
    let digits: Zeroizing<Vec<u8>> =
        Zeroizing::new(text.bytes().filter(|b| !b.is_ascii_whitespace() && *b != b'-').collect());
    let mut key = Zeroizing::new([0u8; 32]);
    let nibble = |b: u8| char::from(b).to_digit(16);
    let valid = digits.len() == 64
        && digits.chunks(2).zip(key.iter_mut()).all(|(pair, out)| match (nibble(pair[0]), nibble(pair[1])) {
            (Some(high), Some(low)) => {
                *out = (high * 16 + low) as u8;
                true
            }
            _ => false,
        });
    if valid {
        Ok(key)
    } else {
        invalid("A chave de recuperação tem 64 dígitos (0-9 e a-f). Confira o que foi digitado.")
    }
}

pub fn load(profile: &Path, name: &str) -> Result<Option<Zeroizing<Vec<u8>>>> {
    match std::fs::read(profile.join(name)) {
        Ok(sealed) => dpapi::unseal(&sealed).map(Some),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn save(profile: &Path, name: &str, secret: &[u8]) -> Result<()> {
    std::fs::create_dir_all(profile)?;
    write_atomically(&profile.join(name), &dpapi::seal(secret)?)
}

/// Never leaves a half-written file under the final name.
pub fn write_atomically(path: &Path, bytes: &[u8]) -> Result<()> {
    let partial = PathBuf::from(format!("{}.{}.partial", path.display(), uuid::Uuid::new_v4()));
    let written = (|| {
        let mut file = std::fs::File::create_new(&partial)?;
        std::io::Write::write_all(&mut file, bytes)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&partial, path)
    })();
    if written.is_err() {
        // Best effort: the destination may have been unplugged.
        let _ = std::fs::remove_file(&partial);
    }
    Ok(written?)
}

#[cfg(windows)]
mod dpapi {
    #![allow(unsafe_code)]
    use crate::error::{Result, invalid};
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    };
    use zeroize::{Zeroize, Zeroizing};

    fn blob(bytes: &[u8]) -> Option<CRYPT_INTEGER_BLOB> {
        Some(CRYPT_INTEGER_BLOB { cbData: u32::try_from(bytes.len()).ok()?, pbData: bytes.as_ptr().cast_mut() })
    }

    /// Copies a blob allocated by Windows, then wipes and frees the original.
    fn take(output: &CRYPT_INTEGER_BLOB) -> Zeroizing<Vec<u8>> {
        // SAFETY: on success DPAPI returns a LocalAlloc'd buffer of exactly cbData bytes, and it is
        // not used again after LocalFree.
        unsafe {
            let bytes = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
            let copy = Zeroizing::new(bytes.to_vec());
            bytes.zeroize();
            LocalFree(output.pbData.cast());
            copy
        }
    }

    pub fn seal(secret: &[u8]) -> Result<Vec<u8>> {
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
        // SAFETY: the input blob outlives the call and DPAPI does not write to it.
        let ok = blob(secret).is_some_and(|input| unsafe {
            CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output) != 0
        });
        if ok { Ok(take(&output).to_vec()) } else { invalid("O Windows não conseguiu proteger a chave.") }
    }

    pub fn unseal(sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
        // SAFETY: as above.
        let ok = blob(sealed).is_some_and(|input| unsafe {
            CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output) != 0
        });
        if ok {
            Ok(take(&output))
        } else {
            invalid(
                "O segredo pertence a outro usuário ou computador. Use a chave de recuperação para restaurar um backup.",
            )
        }
    }
}

#[cfg(not(windows))]
mod dpapi {
    use crate::error::{Result, invalid};
    use zeroize::Zeroizing;

    const UNSUPPORTED: &str = "O cofre de chaves só está disponível no Windows.";

    pub fn seal(_: &[u8]) -> Result<Vec<u8>> {
        invalid(UNSUPPORTED)
    }

    pub fn unseal(_: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        invalid(UNSUPPORTED)
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn keys_survive_a_restart_and_are_not_stored_in_clear() {
        let dir = tempfile::tempdir().unwrap();
        let first = Keys::load_or_create(dir.path(), false).unwrap();
        let again = Keys::load_or_create(dir.path(), true).unwrap();
        assert_eq!((*first.database, *first.backup), (*again.database, *again.backup));
        assert_ne!(*first.database, *first.backup);
        let file = std::fs::read(dir.path().join(KEYS_FILE)).unwrap();
        assert!(!file.windows(32).any(|w| w == first.database.as_ref()));
    }

    #[test]
    fn never_replaces_a_missing_key_of_existing_data() {
        let dir = tempfile::tempdir().unwrap();
        assert!(Keys::load_or_create(dir.path(), true).is_err());
        assert!(!dir.path().join(KEYS_FILE).exists());
    }

    #[test]
    fn tampered_secrets_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), "x", b"segredo").unwrap();
        assert_eq!(load(dir.path(), "x").unwrap().unwrap().as_slice(), b"segredo");
        let mut bytes = std::fs::read(dir.path().join("x")).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        std::fs::write(dir.path().join("x"), bytes).unwrap();
        assert!(load(dir.path(), "x").is_err());
        assert!(load(dir.path(), "ausente").unwrap().is_none());
    }

    #[test]
    fn recovery_keys_round_trip_as_text() {
        let key = random_key().unwrap();
        let text = format_key(&key);
        assert_eq!(text.len(), 64 + 7);
        assert_eq!(*parse_key(&text).unwrap(), *key);
        assert_eq!(*parse_key(&text.replace('-', "").to_uppercase()).unwrap(), *key);
        assert!(parse_key("abc").is_err() && parse_key(&"g".repeat(64)).is_err());
    }
}
