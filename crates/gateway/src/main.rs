//! `finance-gateway` serves; `finance-gateway issue <user> <days>` prints an access code;
//! `finance-gateway health` is the container's health check.

use finance_gateway::{Config, PLUGGY_API, license, router};
use std::io::{Read, Write};
use std::time::{SystemTime, UNIX_EPOCH};

type Failure = Box<dyn std::error::Error>;

fn required(name: &str) -> Result<String, Failure> {
    std::env::var(name).ok().filter(|v| !v.is_empty()).ok_or_else(|| format!("Defina {name}.").into())
}

fn secret() -> Result<Vec<u8>, Failure> {
    let secret = required("GATEWAY_SECRET")?;
    if secret.len() < 32 {
        return Err("GATEWAY_SECRET precisa de pelo menos 32 caracteres aleatórios.".into());
    }
    Ok(secret.into_bytes())
}

fn port() -> u16 {
    std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8080)
}

fn issue(user: &str, days: &str) -> Result<(), Failure> {
    if !license::valid_user(user) {
        return Err("Use só letras minúsculas, números e hífen no nome do usuário.".into());
    }
    let days: u64 = days.parse()?;
    let expiry = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs() + days.min(3650) * 86_400;
    writeln!(std::io::stdout(), "{}", license::issue(&secret()?, user, expiry))?;
    Ok(())
}

fn health() -> Result<(), Failure> {
    let mut stream = std::net::TcpStream::connect(("127.0.0.1", port()))?;
    stream.write_all(b"GET /health HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n")?;
    let mut answer = String::new();
    stream.read_to_string(&mut answer)?;
    if answer.starts_with("HTTP/1.1 200") { Ok(()) } else { Err("sem saúde".into()) }
}

async fn serve() -> Result<(), Failure> {
    let config = Config {
        client_id: required("PLUGGY_CLIENT_ID")?,
        client_secret: required("PLUGGY_CLIENT_SECRET")?,
        secret: secret()?,
        revoked: std::env::var("GATEWAY_REVOKED").unwrap_or_default().split(',').map(|u| u.trim().to_owned()).collect(),
        upstream: PLUGGY_API.to_owned(),
    };
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port())).await?;
    eprintln!("finance-gateway na porta {}", port());
    axum::serve(listener, router(config)).with_graceful_shutdown(shutdown()).await?;
    Ok(())
}

async fn shutdown() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signals");
        tokio::select! {
            _ = term.recv() => {}
            _ = tokio::signal::ctrl_c() => {}
        }
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}

#[tokio::main]
async fn main() -> Result<(), Failure> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        [] => serve().await,
        ["issue", user, days] => issue(user, days),
        ["health"] => health(),
        _ => Err("Uso: finance-gateway [issue <usuário> <dias> | health]".into()),
    }
}
