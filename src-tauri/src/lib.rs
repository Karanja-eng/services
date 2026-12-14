mod backend;

use backend::{probe_http_health, BackendManager, BackendStatus};
use serde::Serialize;
use tauri::{Manager, RunEvent, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo {
    platform: String,
    app_version: String,
    webview2_available: bool,
    backend: BackendStatus,
}

#[tauri::command]
fn get_backend_status(manager: State<'_, BackendManager>) -> BackendStatus {
    manager.status()
}

#[tauri::command]
fn start_backend(manager: State<'_, BackendManager>) -> Result<BackendStatus, String> {
    manager.start()
}

#[tauri::command]
fn stop_backend(manager: State<'_, BackendManager>) -> BackendStatus {
    manager.stop()
}

#[tauri::command]
fn restart_backend(manager: State<'_, BackendManager>) -> Result<BackendStatus, String> {
    manager.restart()
}

#[tauri::command]
fn check_backend_health(url: Option<String>, manager: State<'_, BackendManager>) -> bool {
    let target = url.unwrap_or_else(|| manager.status().api_base);
    probe_http_health(&target)
}

#[tauri::command]
fn get_runtime_info(manager: State<'_, BackendManager>) -> RuntimeInfo {
    RuntimeInfo {
        platform: std::env::consts::OS.to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        webview2_available: true,
        backend: manager.status(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let backend_manager = BackendManager::new();
    let manager_for_exit = backend_manager.clone();

    let app = tauri::Builder::default()
        .manage(backend_manager)
        .setup(|app| {
            let manager = app.state::<BackendManager>();
            if let Ok(res_dir) = app.path().resource_dir() {
                manager.set_resource_dir(res_dir);
            }
            // Start or attach to the FastAPI backend asynchronously so the UI opens immediately.
            let m = manager.inner().clone();
            std::thread::spawn(move || {
                let _ = m.start();
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_backend_status,
            start_backend,
            stop_backend,
            restart_backend,
            check_backend_health,
            get_runtime_info
        ])
        .build(tauri::generate_context!())
        .expect("error while building Fundi Studio desktop application");

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
            let _ = manager_for_exit.stop();
        }
    });
}
