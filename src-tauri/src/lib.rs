// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

pub mod automations;
mod browser;
mod connectors;
mod actions;
mod google;
pub mod creator;
pub mod gateway;
pub mod models;
pub mod orchestrator;
pub mod protocols;
pub mod providers;
pub mod sandbox;
pub mod security;
pub mod smart_setup;
pub mod storage;
pub mod system_tools;
pub mod workspace;

#[cfg(feature = "desktop")]
mod desktop_shell {
    use crate::gateway::{dispatch_rpc_command, start_remote_gateway};
    use crate::orchestrator::NubiCore;
    use serde_json::Value;
    use tauri::{Emitter, LogicalPosition, LogicalSize, Manager, WebviewBuilder, WebviewUrl};

    const EMBEDDED_BROWSER_LABEL: &str = "nubi-embedded-browser";

    #[tauri::command]
    pub async fn nubi_rpc(
        state: tauri::State<'_, NubiCore>,
        command: String,
        args: Value,
    ) -> Result<Value, String> {
        dispatch_rpc_command(&state, &command, args)
            .await
            .map_err(|e| e.to_string())
    }

    fn validate_dock_url(url: &str) -> Result<tauri::Url, String> {
        let parsed: tauri::Url = url
            .trim()
            .parse()
            .map_err(|e| format!("Invalid URL '{url}': {e}"))?;
        match parsed.scheme() {
            "http" | "https" => Ok(parsed),
            scheme => Err(format!(
                "Unsupported URL scheme '{scheme}': only http and https are allowed in the embedded browser"
            )),
        }
    }

    #[tauri::command]
    pub async fn nubi_browser_dock(
        app: tauri::AppHandle,
        url: String,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    ) -> Result<(), String> {
        let parsed = validate_dock_url(&url)?;

        if let Some(existing) = app.get_webview(EMBEDDED_BROWSER_LABEL) {
            let _ = existing.navigate(parsed);
            let _ = existing.set_position(LogicalPosition::new(x, y));
            let _ = existing.set_size(LogicalSize::new(width.max(200.0), height.max(160.0)));
            return Ok(());
        }

        let window = app
            .get_window("main")
            .ok_or_else(|| "Main desktop window not found".to_string())?;

        let builder = WebviewBuilder::new(EMBEDDED_BROWSER_LABEL, WebviewUrl::External(parsed))
            .auto_resize();

        window
            .add_child(
                builder,
                LogicalPosition::new(x, y),
                LogicalSize::new(width.max(200.0), height.max(160.0)),
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    #[tauri::command]
    pub async fn nubi_browser_close(app: tauri::AppHandle) -> Result<(), String> {
        if let Some(existing) = app.get_webview(EMBEDDED_BROWSER_LABEL) {
            existing.close().map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn launch() {
        tauri::Builder::default()
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_shell::init())
            .setup(|app| {
                let _=crate::browser::RESOURCES.set(app.path().resource_dir()?);
                let data_dir = app
                    .path()
                    .app_data_dir()
                    .unwrap_or_else(|_| std::env::temp_dir().join("nubi-desktop"));

                let core = NubiCore::initialize(data_dir)
                    .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)?;

                let mut rx = core.event_tx.subscribe();
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    while let Ok(ev) = rx.recv().await {
                        let _ = handle.emit("nubi-event", ev);
                    }
                });

                let core_sched = core.clone();
                tauri::async_runtime::spawn(async move {
                    // Must run inside a Tokio context: Tauri's setup hook has no active reactor.
                    core_sched.spawn_scheduler_loop();
                });
                let core_gw = core.clone();
                tauri::async_runtime::spawn(async move {
                    if let Ok(addr) = start_remote_gateway(core_gw.clone()).await {
                        let mut cfg = core_gw.remote_config.write().await;
                        cfg.port = addr.port();
                    }
                });

                // Explicit hide keeps the scheduler alive. Native close still exits.
                use tauri::menu::{Menu,MenuItem};
                let show=MenuItem::with_id(app,"show","Abrir / Open",true,None::<&str>)?;
                let hide=MenuItem::with_id(app,"hide","Ocultar / Hide",true,None::<&str>)?;
                let exit=MenuItem::with_id(app,"quit","Sair / Quit",true,None::<&str>)?;
                let menu=Menu::with_items(app,&[&show,&hide,&exit])?;
                if let Some(icon)=app.default_window_icon(){
                    let result=tauri::tray::TrayIconBuilder::new().icon(icon.clone()).tooltip("Nubi").menu(&menu)
                        .on_menu_event(|app,event|{
                            if event.id.as_ref()=="quit"{app.exit(0);return}
                            if let Some(w)=app.get_webview_window("main"){
                                if event.id.as_ref()=="hide"{let _=w.hide();}
                                if event.id.as_ref()=="show"{let _=w.show();let _=w.unminimize();let _=w.set_focus();}
                            }
                        }).build(app);
                    if let Ok(tray)=result{app.manage(tray);}
                }
                app.manage(core);
                Ok(())
            })
            .invoke_handler(tauri::generate_handler![
                nubi_rpc,
                nubi_browser_dock,
                nubi_browser_close
            ])
            .run(tauri::generate_context!())
            .expect("error while running Nubi desktop application");
    }

    #[cfg(test)]
    mod tests {
        use super::validate_dock_url;

        #[test]
        fn dock_url_allows_only_http_and_https() {
            assert!(validate_dock_url("https://alxia.me").is_ok());
            assert!(validate_dock_url("http://127.0.0.1:1420").is_ok());
            assert!(validate_dock_url("file:///etc/passwd").is_err());
            assert!(validate_dock_url("javascript:alert(1)").is_err());
            assert!(validate_dock_url("data:text/html,hi").is_err());
        }
    }
}

#[cfg_attr(all(feature = "desktop", mobile), tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(feature = "desktop")]
    desktop_shell::launch();

    #[cfg(not(feature = "desktop"))]
    eprintln!("Nubi compiled without 'desktop' feature; use `nubi-daemon` binary.");
}
