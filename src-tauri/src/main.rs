//! The window. It holds no rule of its own: every request goes to `finance_app::api::call`.
//! `Financas.exe --mcp` runs the MCP server on the same profile, without a window.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod updates;

use finance_app::app::default_profile;
use finance_app::{App, api};
use serde_json::Value;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

/// The open profile; empty until `open_profile`, or when it cannot be opened.
#[derive(Default)]
struct Profile(Mutex<Option<Arc<App>>>);

impl Profile {
    fn get(&self) -> Option<Arc<App>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }
}

/// Bank and disk work happens off the threads that draw the window.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> finance_app::error::Result<T> + Send + 'static,
) -> Result<T, String> {
    match tauri::async_runtime::spawn_blocking(work).await {
        Ok(result) => result.map_err(|e| e.to_string()),
        Err(_) => Err("Erro inesperado. Tente de novo.".into()),
    }
}

#[tauri::command]
async fn call(profile: State<'_, Profile>, name: String, args: Value) -> Result<Value, String> {
    let Some(app) = profile.get() else { return Err("Os dados ainda não foram abertos.".into()) };
    blocking(move || api::call(&app, &name, args)).await
}

#[tauri::command]
async fn open_profile(profile: State<'_, Profile>) -> Result<(), String> {
    if profile.get().is_some() {
        return Ok(());
    }
    keep(&profile, blocking(|| App::open(&default_profile()?)).await?);
    Ok(())
}

/// For a profile whose keys were lost. The old files are set aside, not deleted.
#[tauri::command]
async fn start_over(profile: State<'_, Profile>) -> Result<(), String> {
    if profile.get().is_some() {
        return Err("Os dados deste perfil já estão abertos.".into());
    }
    keep(&profile, blocking(|| App::start_over(&default_profile()?)).await?);
    Ok(())
}

fn keep(profile: &Profile, app: App) {
    let mut slot = profile.0.lock().unwrap_or_else(PoisonError::into_inner);
    if slot.is_some() {
        return;
    }
    let app = Arc::new(app);
    *slot = Some(app.clone());
    drop(slot);
    std::thread::spawn(move || {
        loop {
            // Outcome is kept in the profile and shown on the screens.
            let _ = app.run_schedule();
            std::thread::sleep(Duration::from_secs(60 * 60));
        }
    });
}

/// Links and the banks' login pages open in the user's own browser, never inside the app.
fn open_outside(app: &AppHandle, url: &Url) {
    if url.scheme() == "https" {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

fn is_ours(url: &Url) -> bool {
    match url.host_str() {
        Some("tauri.localhost") => true,
        Some("localhost") => cfg!(debug_assertions) && url.port() == Some(1420),
        _ => url.scheme() == "tauri" || url.as_str() == "about:blank",
    }
}

fn main() {
    if std::env::args().any(|arg| arg == "--mcp") {
        if let Err(error) = finance_mcp::run() {
            eprintln!("{error}");
            std::process::exit(1);
        }
        return;
    }
    let context = tauri::generate_context!();
    let mut builder = tauri::Builder::default()
        // First: a second start only brings the open window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());
    if context.config().plugins.0.contains_key("updater") {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder
        .manage(Profile::default())
        .invoke_handler(tauri::generate_handler![call, open_profile, start_over])
        .setup(|app| {
            let handle = app.handle().clone();
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Finanças")
                .inner_size(1280.0, 860.0)
                .min_inner_size(380.0, 520.0)
                .on_navigation(is_ours)
                .on_new_window(move |url, _| {
                    open_outside(&handle, &url);
                    NewWindowResponse::Deny
                })
                .build()?;
            updates::attach(app.handle(), &window)?;
            Ok(())
        })
        .run(context)
        .expect("a janela não pôde ser aberta");
}
