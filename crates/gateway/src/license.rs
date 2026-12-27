//! Access codes: `user.expiry.signature`. The server keeps no list of users, so there is nothing
//! to leak; revoking one before it expires is done by name in the configuration.

use hmac::{Hmac, Mac};
use sha2::Sha256;

fn mac(secret: &[u8], user: &str, expiry: u64) -> Hmac<Sha256> {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret).expect("any key length works");
    mac.update(format!("financas-gateway-v1\n{user}\n{expiry}").as_bytes());
    mac
}

pub fn valid_user(user: &str) -> bool {
    (1..=64).contains(&user.len()) && user.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub fn issue(secret: &[u8], user: &str, expiry: u64) -> String {
    let signature = mac(secret, user, expiry).finalize().into_bytes();
    let hex: String = signature.iter().map(|b| format!("{b:02x}")).collect();
    format!("{user}.{expiry}.{hex}")
}

/// The user the code belongs to, if it is genuine and still valid.
pub fn verify<'a>(secret: &[u8], code: &'a str, now: u64) -> Option<&'a str> {
    let mut parts = code.split('.');
    let (user, expiry, hex) = (parts.next()?, parts.next()?.parse().ok()?, parts.next()?);
    if parts.next().is_some() || !valid_user(user) || expiry <= now || hex.len() != 64 || !hex.is_ascii() {
        return None;
    }
    let signature: Vec<u8> =
        (0..64).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16)).collect::<Result<_, _>>().ok()?;
    // Constant-time comparison.
    mac(secret, user, expiry).verify_slice(&signature).ok().map(|()| user)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_genuine_codes_within_validity() {
        let secret = b"segredo";
        let code = issue(secret, "ana-1", 1000);
        assert_eq!(verify(secret, &code, 999), Some("ana-1"));
        assert_eq!(verify(secret, &code, 1000), None);
        assert_eq!(verify(b"outro", &code, 1), None);
        assert_eq!(verify(secret, &code.replace("ana-1", "bia-1"), 1), None);
        assert_eq!(verify(secret, &code.replace(".1000.", ".9000."), 1), None);
        assert_eq!(verify(secret, &format!("{code}.x"), 1), None);
        assert_eq!(verify(secret, &format!("ana-1.1000.{}", "é".repeat(32)), 1), None);
        assert_eq!(verify(secret, "", 1), None);
        assert!(!valid_user("Ana") && !valid_user("a.b") && !valid_user(""));
    }
}
