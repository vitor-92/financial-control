//! "Atualização" menu: checks, asks and installs. Nothing is downloaded without a yes, and the
//! data is copied before the new version touches it.

use crate::Profile;
use finance_app::app::default_profile;
use std::{
    fs,
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{
    AppHandle, Manager, WebviewWindow, Wry,
    menu::{CheckMenuItem, MenuBuilder, MenuItem, SubmenuBuilder},
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};
use tauri_plugin_updater::{Update, UpdaterExt};

struct Updates {
    available: Mutex<Option<Update>>,
    checking: AtomicBool,
    available_item: MenuItem<Wry>,
    menu: tauri::menu::Submenu<Wry>,
    startup: CheckMenuItem<Wry>,
    muted: PathBuf,
}

pub fn attach(app: &AppHandle, window: &WebviewWindow) -> tauri::Result<()> {
    let muted = default_profile().unwrap_or_default().join("mute-update-startup");
    let available_item = MenuItem::with_id(app, "install", "Instalar atualização", false, None::<&str>)?;
    let check = MenuItem::with_id(app, "check", "Buscar atualização", true, None::<&str>)?;
    let startup = CheckMenuItem::with_id(app, "startup", "Avisar ao iniciar", true, !muted.exists(), None::<&str>)?;
    let updates = SubmenuBuilder::new(app, "Atualização")
        .item(&available_item)
        .item(&check)
        .separator()
        .item(&startup)
        .build()?;
    window.set_menu(MenuBuilder::new(app).item(&updates).build()?)?;
    app.manage(Updates {
        available: Mutex::new(None),
        checking: AtomicBool::new(false),
        available_item,
        menu: updates,
        startup,
        muted,
    });
    window.on_menu_event(move |window, event| {
        let app = window.app_handle().clone();
        match event.id().as_ref() {
            "startup" => {
                let state = app.state::<Updates>();
                let previous = !state.muted.exists();
                let current = state.startup.is_checked().unwrap_or(previous);
                let result = if current {
                    fs::remove_file(&state.muted)
                        .or_else(|e| if e.kind() == std::io::ErrorKind::NotFound { Ok(()) } else { Err(e) })
                } else {
                    fs::write(&state.muted, [])
                };
                if result.is_err() {
                    let _ = state.startup.set_checked(previous);
                    app.dialog()
                        .message("Não foi possível salvar a preferência de atualização.")
                        .title("Atualização")
                        .show(|_| {});
                }
            }
            "check" => {
                tauri::async_runtime::spawn(check_update(app, CheckReason::Manual));
            }
            "install" => {
                tauri::async_runtime::spawn(show_known(app));
            }
            _ => {}
        }
    });
    tauri::async_runtime::spawn(check_update(app.clone(), CheckReason::Startup));
    Ok(())
}

enum CheckReason {
    Startup,
    Manual,
}

async fn check_update(app: AppHandle, reason: CheckReason) {
    let state = app.state::<Updates>();
    if state.checking.swap(true, Ordering::AcqRel) {
        return;
    }
    let manual = matches!(reason, CheckReason::Manual);
    if !app.config().plugins.0.contains_key("updater") {
        if manual {
            message(&app, "Este pacote de desenvolvimento não tem um canal de atualizações configurado.");
        }
        state.checking.store(false, Ordering::Release);
        return;
    }
    let result = match app
        .updater_builder()
        .configure_client(|client| client.https_only(true))
        .timeout(Duration::from_secs(8))
        .build()
    {
        Ok(updater) => updater.check().await,
        Err(error) => Err(error),
    };
    match result {
        Ok(Some(update)) if update.download_url.scheme() == "https" => {
            *state.available.lock().expect("update state") = Some(update.clone());
            let _ = state.menu.set_text(format!("Atualização disponível ({})", update.version));
            let _ = state.available_item.set_enabled(true);
            if manual || !state.muted.exists() {
                offer(&app, update).await;
            }
        }
        Ok(None) => {
            *state.available.lock().expect("update state") = None;
            let _ = state.menu.set_text("Atualização");
            let _ = state.available_item.set_enabled(false);
            if manual {
                message(&app, "Você já está na versão mais recente.");
            }
        }
        _ if manual => {
            message(&app, "Não foi possível consultar atualizações. Seus dados locais continuam acessíveis.")
        }
        _ => {}
    }
    state.checking.store(false, Ordering::Release);
}

async fn show_known(app: AppHandle) {
    let state = app.state::<Updates>();
    if state.checking.swap(true, Ordering::AcqRel) {
        return;
    }
    let update = state.available.lock().expect("update state").clone();
    if let Some(update) = update {
        offer(&app, update).await;
    }
    state.checking.store(false, Ordering::Release);
}

async fn offer(app: &AppHandle, update: Update) {
    let description =
        format!("A versão {} está disponível. Baixar e instalar agora? O aplicativo será reiniciado.", update.version);
    let decision = app
        .dialog()
        .message(description)
        .title("Atualização disponível")
        .buttons(MessageDialogButtons::OkCancelCustom("Sim".into(), "Não".into()))
        .blocking_show_with_result();
    if decision != MessageDialogResult::Custom("Sim".into()) {
        return;
    }

    if let Some(profile) = app.state::<Profile>().get()
        && let Err(error) = crate::blocking(move || profile.safety_backup()).await
    {
        message(app, &format!("A atualização não foi instalada porque a cópia de segurança falhou: {error}"));
        return;
    }
    let mut update = update;
    update.timeout = Some(Duration::from_secs(600));
    if update.download_and_install(|_, _| {}, || {}).await.is_err() {
        message(app, "A atualização não pôde ser baixada ou validada.");
    }
}

fn message(app: &AppHandle, text: &str) {
    app.dialog().message(text).title("Atualização").show(|_| {});
}
