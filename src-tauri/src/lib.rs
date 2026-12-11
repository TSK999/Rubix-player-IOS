mod desktop_library;
use desktop_library::*;
mod credentials;
mod desktop_files;
use desktop_files::*;

use rubix_core::{
    config::{Config, Preferences, ServerConfig},
    navidrome::{Navidrome, Params, Session},
    proxy::{self, ProxyHandle},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;
use zeroize::Zeroizing;

struct Backend {
    api: Arc<Navidrome>,
    library: Arc<rubix_core::desktop::catalog::Library>,
    proxy: ProxyHandle,
    root: PathBuf,
    config: Mutex<Config>,
    connection_lock: tokio::sync::Mutex<()>,
    discord: rubix_core::discord::DiscordHandle,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    server: Option<ServerConfig>,
    preferences: Preferences,
    connected: bool,
    media_base_url: String,
    version: &'static str,
    restore_error: Option<String>,
}

impl Backend {
    fn config(&self) -> Result<Config, String> {
        self.config
            .lock()
            .map(|v| v.clone())
            .map_err(|_| "Cannot read application settings.".into())
    }
    fn save_config(&self, next: Config) -> Result<(), String> {
        let mut config = self
            .config
            .lock()
            .map_err(|_| "Cannot update application settings.")?;
        next.save(&self.root)?;
        self.discord
            .configure(next.preferences.experience.discord.clone());
        *config = next;
        Ok(())
    }
    async fn snapshot(&self, restore_error: Option<String>) -> Result<Snapshot, String> {
        let config = self.config()?;
        Ok(Snapshot {
            server: config.server,
            preferences: config.preferences,
            connected: self.api.session.read().await.is_some(),
            media_base_url: self.proxy.base_url().await,
            version: env!("CARGO_PKG_VERSION"),
            restore_error,
        })
    }
}

#[tauri::command]
async fn bootstrap(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<Backend>>,
) -> Result<Snapshot, String> {
    let _guard = state.connection_lock.lock().await;
    let mut error = None;
    if state.api.session.read().await.is_none() {
        if let Some(server) = state.config()?.server {
            let restored = async {
                let password = credentials::load(&server)?;
                let session = Session::new(&server.url, &server.username, password)?;
                for attempt in 1..=2 {
                    let _ = app.emit(
                        "rubix:startup",
                        serde_json::json!({"stage":"connecting", "attempt":attempt}),
                    );
                    let result = tokio::time::timeout(
                        Duration::from_secs(6),
                        state.api.json_with(&session, "ping", &vec![]),
                    )
                    .await
                    .unwrap_or_else(|_| Err("Server request timed out.".into()));
                    match result {
                        Ok(_) => break,
                        Err(message) => {
                            if attempt == 2
                                || message.contains("Authentication")
                                || message.contains("permission")
                                || message.contains("redirect")
                            {
                                return Err(message);
                            }
                            let _ = app.emit(
                                "rubix:startup",
                                serde_json::json!({"stage":"reconnecting", "attempt":2}),
                            );
                            tokio::time::sleep(Duration::from_millis(400)).await;
                        }
                    }
                }
                *state.api.session.write().await = Some(session);
                Ok::<(), String>(())
            }
            .await;
            if let Err(message) = restored {
                error = Some(message);
            }
        }
    }
    state.snapshot(error).await
}

#[tauri::command]
async fn connect_server(
    state: tauri::State<'_, Arc<Backend>>,
    url: String,
    username: String,
    password: String,
) -> Result<Snapshot, String> {
    let _guard = state.connection_lock.lock().await;
    let password = Zeroizing::new(password);
    let session = Session::new(&url, &username, password.to_string())?;
    state.api.json_with(&session, "ping", &vec![]).await?;
    credentials::save(&session.server, &password)?;
    let old_server = state.config()?.server;
    let mut config = state.config()?;
    config.server = Some(session.server.clone());
    state.save_config(config)?;
    let mut warning = None;
    if let Some(old) = old_server {
        if old.url != session.server.url || old.username != session.server.username {
            warning = credentials::delete(&old).err();
        }
    }
    *state.api.session.write().await = Some(session);
    state.proxy.rotate().await;
    state.snapshot(warning).await
}

#[tauri::command]
async fn reconnect_server(state: tauri::State<'_, Arc<Backend>>) -> Result<Snapshot, String> {
    let _guard = state.connection_lock.lock().await;
    let config = state.config()?;
    let server = config
        .server
        .ok_or("No saved server. Enter a server address and credentials.")?;
    let password = credentials::load(&server)?;
    let session = Session::new(&server.url, &server.username, password)?;
    state.api.json_with(&session, "ping", &vec![]).await?;
    *state.api.session.write().await = Some(session);
    state.proxy.rotate().await;
    state.snapshot(None).await
}

#[tauri::command]
async fn disconnect_server(state: tauri::State<'_, Arc<Backend>>) -> Result<(), String> {
    let _guard = state.connection_lock.lock().await;
    let mut config = state.config()?;
    if let Some(server) = &config.server {
        credentials::delete(server)?;
    }
    config.server = None;
    state.save_config(config)?;
    *state.api.session.write().await = None;
    state.proxy.rotate().await;
    state.api.clear_cache().await?;
    Ok(())
}

#[tauri::command]
async fn api_call(
    state: tauri::State<'_, Arc<Backend>>,
    endpoint: String,
    params: Params,
    startup: Option<bool>,
) -> Result<Value, String> {
    let (ns, session) = desktop_library::context(&state).await?;
    let call = state.library.call(&ns, session, &endpoint, &params);
    let result = if startup.unwrap_or(false) {
        tokio::time::timeout(Duration::from_secs(8), call)
            .await
            .map_err(|_| {
                "The library is still being organized. It will appear when indexing completes."
                    .to_string()
            })??
    } else {
        call.await?
    };
    desktop_library::check(&state, &ns).await?;
    Ok(result)
}

#[tauri::command]
fn save_preferences(
    state: tauri::State<'_, Arc<Backend>>,
    preferences: Preferences,
) -> Result<(), String> {
    preferences.validate()?;
    let mut config = state.config()?;
    config.preferences = preferences;
    state.save_config(config)
}

#[tauri::command]
async fn clear_cache(state: tauri::State<'_, Arc<Backend>>) -> Result<(), String> {
    let (ns, session) = desktop_library::context(&state).await?;
    state
        .library
        .synchronize(
            &ns,
            session.ok_or("Reconnect to Navidrome before clearing the library cache.")?,
            true,
        )
        .await?;
    desktop_library::check(&state, &ns).await?;
    Ok(())
}

#[tauri::command]
async fn delivery_info(
    state: tauri::State<'_, Arc<Backend>>,
    id: String,
    quality: String,
) -> Result<Option<rubix_core::media_info::DeliveryInfo>, String> {
    Ok(state.proxy.info(&id, &quality).await)
}

#[tauri::command]
async fn export_metadata(
    app: tauri::AppHandle,
    payload: rubix_core::metadata_export::MetadataExport,
) -> Result<bool, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Metadata draft", &["zip"])
        .set_file_name("Rubix_metadata_draft.zip")
        .save_file(move |path| {
            let _ = send.send(path);
        });
    let selected = receive
        .await
        .map_err(|_| "Export dialog closed unexpectedly.".to_string())?;
    let Some(file) = selected else {
        return Ok(false);
    };
    let path = file
        .into_path()
        .map_err(|_| "Choose a local export location.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        rubix_core::metadata_export::export(&path, payload)
    })
    .await
    .map_err(|_| "Metadata export failed.".to_string())??;
    Ok(true)
}

#[tauri::command]
async fn update_presence(
    state: tauri::State<'_, Arc<Backend>>,
    presence: Option<rubix_core::discord::Presence>,
) -> Result<(), String> {
    state.discord.update(presence)
}
#[tauri::command]
async fn discord_status(
    state: tauri::State<'_, Arc<Backend>>,
) -> Result<rubix_core::discord::Status, String> {
    Ok(state.discord.status().await)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        & !tauri_plugin_window_state::StateFlags::VISIBLE,
                )
                .build(),
        )
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let root = app.path().app_data_dir()?;
            let config = Config::load(&root);
            // Resolve saved colors before creating a visible HWND/WebView2 surface.
            let launch = rubix_core::startup::resolve_theme(&config.preferences);
            let color = &launch.background;
            let background = tauri::webview::Color(
                u8::from_str_radix(&color[1..3], 16)?,
                u8::from_str_radix(&color[3..5], 16)?,
                u8::from_str_radix(&color[5..7], 16)?,
                255,
            );
            let initialization = rubix_core::startup::initialization_script(
                &config.preferences,
                config.server.is_some(),
            );
            let api = Arc::new(
                Navidrome::new(app.path().app_cache_dir()?).map_err(std::io::Error::other)?,
            );
            let proxy = tauri::async_runtime::block_on(proxy::start(api.clone()))
                .map_err(std::io::Error::other)?;
            let discord = tauri::async_runtime::block_on(async {
                rubix_core::discord::DiscordHandle::start(
                    config.preferences.experience.discord.clone(),
                )
            });
            let library = rubix_core::desktop::catalog::Library::new(root.clone(), api.clone())
                .map_err(std::io::Error::other)?;
            app.manage(Arc::new(Backend {
                library,
                discord,
                api,
                proxy,
                root,
                config: Mutex::new(config),
                connection_lock: tokio::sync::Mutex::new(()),
            }));
            tauri::WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?
                .background_color(background)
                .initialization_script(initialization)
                .build()?;
            let show = MenuItem::with_id(app, "show", "Rubix Player", true, None::<&str>)?;
            let play = MenuItem::with_id(app, "play", "Play / Pause", true, None::<&str>)?;
            let next = MenuItem::with_id(app, "next", "Next track", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &play, &next, &quit])?;
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Rubix Player")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quit" => app.exit(0),
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                    }
                    "play" => {
                        let _ = app.emit("rubix:transport", "toggle");
                    }
                    "next" => {
                        let _ = app.emit("rubix:transport", "next");
                    }
                    _ => (),
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(w) = tray.app_handle().get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Resized(_) | WindowEvent::Focused(_)) {
                let visible =
                    window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false);
                let _ = window.emit("rubix:visibility", visible);
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let backend = window.state::<Arc<Backend>>();
                let minimize = backend
                    .config()
                    .map(|c| c.preferences.minimize_to_tray)
                    .unwrap_or(false);
                if minimize {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window.emit("rubix:visibility", false);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            credentials::account_storage,
            library_sync,
            library_status,
            library_metadata,
            lyrics_get,
            library_configure,
            library_manage,
            library_review,
            library_provider_key,
            bootstrap,
            connect_server,
            reconnect_server,
            disconnect_server,
            api_call,
            save_preferences,
            clear_cache,
            delivery_info,
            export_metadata,
            update_presence,
            discord_status,
            import_background,
            background_info,
            import_json,
            export_json,
            window_fullscreen
        ])
        .build(tauri::generate_context!())
        .expect("Rubix Player could not start")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(state) = app.try_state::<Arc<Backend>>() {
                    tauri::async_runtime::block_on(state.discord.shutdown());
                }
            }
        });
}
