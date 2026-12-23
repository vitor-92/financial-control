#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod sidecar;
mod updates;

use std::{io, path::PathBuf, thread};
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

fn profile_directory() -> io::Result<PathBuf> {
    let path = if let Some(index) = std::env::args_os().position(|arg| arg == "--profile") {
        std::env::args_os().nth(index + 1).map(PathBuf::from)
    } else {
        std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("OrcaFinancas"))
    };
    let path = path.ok_or_else(|| io::Error::other("Pasta de perfil ausente."))?;
    if !matches!(path.components().next(), Some(std::path::Component::Prefix(prefix)) if matches!(prefix.kind(), std::path::Prefix::Disk(_)))
        || !path.is_absolute()
    {
        return Err(io::Error::other(
            "O perfil precisa estar em um disco local.",
        ));
    }
    let path = std::path::absolute(path)?;
    let drive = path
        .to_string_lossy()
        .encode_utf16()
        .take(3)
        .chain([0])
        .collect::<Vec<_>>();
    if unsafe { windows_sys::Win32::Storage::FileSystem::GetDriveTypeW(drive.as_ptr()) } == 4 {
        return Err(io::Error::other(
            "O perfil precisa estar em um disco local.",
        ));
    }
    Ok(path)
}

fn main() {
    let context = tauri::generate_context!();
    let mut builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
    if context.config().plugins.0.contains_key("updater") {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    let app = builder
        .setup(|app| {
            let app = app.handle().clone();
            thread::spawn(move || {
                if let Err(error) = open(&app) {
                    app.dialog()
                        .message(error.to_string())
                        .title("Orca Finanças")
                        .blocking_show();
                    app.exit(1);
                } else {
                    // The Windows profile mutex is owned by this thread.
                    loop {
                        thread::park();
                    }
                }
            });
            Ok(())
        })
        .build(context)
        .expect("Falha no ambiente Tauri.");
    app.run(|app, event| {
        if matches!(event, RunEvent::Exit) {
            if let Some(runtime) = app.try_state::<sidecar::Runtime>() {
                runtime.stop();
            }
        }
    });
}

fn open(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let profile = profile_directory()?;
    let sidecar = std::env::current_exe()?
        .parent()
        .ok_or_else(|| io::Error::other("Pasta do executável ausente."))?
        .join("sidecar");
    let (runtime, origin) = sidecar::Runtime::start(&profile, &sidecar)?;
    app.manage(runtime);
    let url = tauri::Url::parse(&origin)?;
    let trusted_origin = url.origin();
    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
        .title("Orca Finanças")
        .inner_size(1200.0, 820.0)
        .min_inner_size(760.0, 520.0)
        .on_navigation(move |target| target.origin() == trusted_origin)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()?;
    updates::attach(app, &window, profile)?;
    Ok(())
}
