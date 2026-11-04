//! Desktop commands only; the iOS and web adapters keep their existing contracts.
use crate::{credentials, Backend};
use rubix_core::desktop::{catalog::namespace, providers::Keys};
use rubix_core::navidrome::Session;
use serde_json::{json, Value};
use std::sync::Arc;

pub(crate) async fn context(state: &Backend) -> Result<(String, Option<Session>), String> {
    let server = state
        .config()?
        .server
        .ok_or("Connect to a Navidrome server to use the library.")?;
    let ns = namespace(&server);
    let session = state
        .api
        .session
        .read()
        .await
        .clone()
        .filter(|s| s.namespace() == ns);
    Ok((ns, session))
}
pub(crate) async fn check(state: &Backend, ns: &str) -> Result<(), String> {
    if context(state).await?.0 != ns {
        return Err("The active library changed. Open this view again.".into());
    }
    Ok(())
}
fn keys() -> Keys {
    Keys {
        audiodb: credentials::provider_load("audiodb")
            .or_else(|| std::env::var("RUBIX_THEAUDIODB_KEY").ok()),
        fanart: credentials::provider_load("fanart")
            .or_else(|| std::env::var("RUBIX_FANART_KEY").ok()),
    }
}
#[tauri::command]
pub async fn library_sync(
    state: tauri::State<'_, Arc<Backend>>,
    clear_cache: Option<bool>,
) -> Result<rubix_core::desktop::catalog::SyncReceipt, String> {
    let (ns, session) = context(&state).await?;
    let session = session.ok_or("Reconnect to Navidrome before synchronizing the library.")?;
    let receipt = state
        .library
        .synchronize(&ns, session, clear_cache.unwrap_or(false))
        .await?;
    check(&state, &ns).await?;
    Ok(receipt)
}
#[tauri::command]
pub async fn library_status(state: tauri::State<'_, Arc<Backend>>) -> Result<Value, String> {
    let Ok((ns, _)) = context(&state).await else {
        return Ok(json!({"cachedAvailable":false}));
    };
    let mut status = state.library.status(&ns).await;
    status["keys"] = json!({"audiodb":keys().audiodb.is_some(),"fanart":keys().fanart.is_some()});
    check(&state, &ns).await?;
    Ok(status)
}
#[tauri::command]
pub async fn library_metadata(
    state: tauri::State<'_, Arc<Backend>>,
    kind: String,
    id: String,
    refresh: Option<bool>,
) -> Result<Value, String> {
    let (ns, session) = context(&state).await?;
    state.library.ensure(&ns, session, false).await?;
    let value = match kind.as_str() {
        "artist" => {
            state
                .library
                .artist(&ns, &id, &keys(), refresh.unwrap_or(false))
                .await?
        }
        "album" => {
            state
                .library
                .album(&ns, &id, refresh.unwrap_or(false))
                .await?
        }
        _ => return Err("Unsupported metadata category.".into()),
    };
    check(&state, &ns).await?;
    Ok(value)
}
#[tauri::command]
pub async fn lyrics_get(
    state: tauri::State<'_, Arc<Backend>>,
    id: String,
    duration: f64,
    refresh: Option<bool>,
) -> Result<Value, String> {
    let (ns, session) = context(&state).await?;
    state.library.ensure(&ns, session, false).await?;
    let value = state
        .library
        .lyrics(&ns, &id, duration, refresh.unwrap_or(false))
        .await?;
    check(&state, &ns).await?;
    Ok(value)
}
#[tauri::command]
pub fn library_configure(
    state: tauri::State<'_, Arc<Backend>>,
    automatic: Option<bool>,
    recording_key: Option<String>,
    offset: Option<f64>,
) -> Result<(), String> {
    state
        .library
        .configure(automatic, recording_key.as_deref(), offset)
}
#[tauri::command]
pub async fn library_manage(
    state: tauri::State<'_, Arc<Backend>>,
    action: String,
    kind: Option<String>,
    confirmed: Option<bool>,
) -> Result<(), String> {
    let (ns, session) = context(&state).await?;
    match action.as_str() {
        "rebuild" => {
            state
                .library
                .synchronize(
                    &ns,
                    session.ok_or("Reconnect to Navidrome before rebuilding the library.")?,
                    false,
                )
                .await?;
            Ok(())
        }
        "refresh" => {
            state.library.ensure(&ns, session, false).await?;
            state
                .library
                .refresh(&ns, kind.as_deref().unwrap_or(""), keys())
                .await
        }
        "cancel" => {
            state.library.cancel(&ns);
            Ok(())
        }
        "clear" => {
            if confirmed != Some(true) {
                return Err("Confirm clearing the selected cache first.".into());
            }
            let kind = kind.ok_or("Choose a cache category.")?;
            let cache = state.library.providers.cache.clone();
            tauri::async_runtime::spawn_blocking(move || cache.clear(&kind))
                .await
                .map_err(|_| "Cannot clear the cache.".to_string())?
        }
        _ => Err("Unsupported library management operation.".into()),
    }
}
#[tauri::command]
pub async fn library_review(
    state: tauri::State<'_, Arc<Backend>>,
    action: Option<String>,
    ids: Option<Vec<String>>,
) -> Result<Value, String> {
    let (ns, _) = context(&state).await?;
    if let Some(action) = action {
        state
            .library
            .override_action(&ns, &action, ids.unwrap_or_default())
            .await?;
    }
    let value = state.library.review(&ns).await;
    check(&state, &ns).await?;
    Ok(value)
}
#[tauri::command]
pub fn library_provider_key(provider: String, value: String) -> Result<(), String> {
    if !["audiodb", "fanart"].contains(&provider.as_str())
        || value.len() > 256
        || !value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_-".contains(c))
    {
        return Err("Enter a valid provider API key.".into());
    }
    credentials::provider_save(&provider, &zeroize::Zeroizing::new(value))
}
