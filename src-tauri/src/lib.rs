// Copyright 2026 Nubi Contributors
// SPDX-License-Identifier: Apache-2.0

pub mod automations;
pub(crate) mod browser;
mod connectors;
mod actions;
mod google;
pub mod creator;
pub mod gateway;
pub mod identity;
pub mod intelligent_browser;
pub mod memory;
pub mod skills;
pub mod models;
pub mod orchestrator;
pub mod protocols;
pub mod providers;
pub mod policy;
pub mod pty_session;
pub mod sandbox;
pub mod semantic;
pub mod mcp_host;
pub mod heartbeat;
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
    use tauri::{Emitter, Manager};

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

    pub fn launch() {
        tauri::Builder::default()
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_shell::init())
            .setup(|app| {
                let _=crate::browser::RESOURCES.set(app.path().resource_dir()?);
                // `NUBI_DATA_DIR` gives the desktop app a portable/QA profile, the same override
                // the headless daemon already supports; without it the OS app-data folder is used.
                let data_dir = std::env::var("NUBI_DATA_DIR")
                    .ok()
                    .map(std::path::PathBuf::from)
                    .filter(|path| !path.as_os_str().is_empty())
                    .unwrap_or_else(|| {
                        app.path()
                            .app_data_dir()
                            .unwrap_or_else(|_| std::env::temp_dir().join("nubi-desktop"))
                    });

                let core = NubiCore::initialize(data_dir)
                    .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)?;

                let mut rx = core.event_tx.subscribe();
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    loop {
                        let ev = match rx.recv().await {
                            Ok(value) => value,
                            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                            Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                        };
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
                nubi_rpc
            ])
            .build(tauri::generate_context!())
            .expect("error while building Nubi desktop application")
            .run(|_, event| {
                if let tauri::RunEvent::Exit = event {
                    tauri::async_runtime::block_on(crate::browser::shutdown_workers());
                }
            });
    }
}

#[cfg_attr(all(feature = "desktop", mobile), tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(feature = "desktop")]
    desktop_shell::launch();

    #[cfg(not(feature = "desktop"))]
    eprintln!("Nubi compiled without 'desktop' feature; use `nubi-daemon` binary.");
}
