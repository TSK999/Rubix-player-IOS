use super::*;
use serde::Deserialize;
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ThemeDocument {
    schema: String,
    theme: rubix_core::experience::Theme,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PreferencesDocument {
    schema: String,
    preferences: Preferences,
}
fn validate_json(kind: &str, data: Value, importing: bool) -> Result<Value, String> {
    match kind {
        "theme" => {
            let mut d: ThemeDocument =
                serde_json::from_value(data).map_err(|_| "Invalid theme JSON.")?;
            if d.schema != "rubix.theme.v1" {
                return Err("Unsupported theme file version.".into());
            }
            d.theme.validate()?;
            if importing {
                d.theme.id = uuid::Uuid::new_v4().to_string();
            }
            serde_json::to_value(d).map_err(|_| "Cannot encode theme.".into())
        }
        "preferences" => {
            let d: PreferencesDocument =
                serde_json::from_value(data).map_err(|_| "Invalid preferences JSON.")?;
            if d.schema != "rubix.preferences.v1" {
                return Err("Unsupported settings file version.".into());
            }
            d.preferences.validate()?;
            serde_json::to_value(d).map_err(|_| "Cannot encode preferences.".into())
        }
        _ => Err("Unsupported JSON export.".into()),
    }
}
async fn pick(app: &tauri::AppHandle, images: bool, save: bool) -> Result<Option<PathBuf>, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let dialog = app.dialog().file();
    let dialog = if images {
        dialog.add_filter("Background image", &["png", "jpg", "jpeg", "gif"])
    } else {
        dialog.add_filter("JSON", &["json"])
    };
    if save {
        dialog
            .set_file_name("Rubix_export.json")
            .save_file(move |path| {
                let _ = send.send(path);
            });
    } else {
        dialog.pick_file(move |path| {
            let _ = send.send(path);
        });
    }
    let file = receive
        .await
        .map_err(|_| "File dialog closed unexpectedly.".to_string())?;
    file.map(|f| f.into_path().map_err(|_| "Choose a local file.".into()))
        .transpose()
}
#[tauri::command]
pub async fn import_background(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<Backend>>,
) -> Result<Option<rubix_core::backgrounds::BackgroundAsset>, String> {
    let Some(file) = pick(&app, true, false).await? else {
        return Ok(None);
    };
    let root = state.root.join("backgrounds");
    tauri::async_runtime::spawn_blocking(move || {
        rubix_core::backgrounds::import(&root, &file).map(Some)
    })
    .await
    .map_err(|_| "Image import failed.".to_string())?
}
#[tauri::command]
pub fn background_info(
    state: tauri::State<'_, Arc<Backend>>,
    id: String,
) -> Result<rubix_core::backgrounds::BackgroundAsset, String> {
    rubix_core::backgrounds::get(&state.root.join("backgrounds"), &id)
}
#[tauri::command]
pub async fn import_json(app: tauri::AppHandle, kind: String) -> Result<Option<Value>, String> {
    let Some(path) = pick(&app, false, false).await? else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let meta = std::fs::metadata(&path).map_err(|_| "Cannot read this JSON file.")?;
        if meta.len() > 1024 * 1024 {
            return Err("JSON files must be smaller than 1 MB.".into());
        }
        let data = std::fs::read(path).map_err(|_| "Cannot read JSON file.")?;
        let value = serde_json::from_slice(&data).map_err(|_| "Cannot parse JSON file.")?;
        validate_json(&kind, value, true).map(Some)
    })
    .await
    .map_err(|_| "JSON import failed.".to_string())?
}
#[tauri::command]
pub async fn export_json(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<Backend>>,
    kind: String,
    data: Value,
) -> Result<bool, String> {
    let value = validate_json(&kind, data, false)?;
    let Some(path) = pick(&app, false, true).await? else {
        return Ok(false);
    };
    if path
        .extension()
        .and_then(|e| e.to_str())
        .is_none_or(|e| !e.eq_ignore_ascii_case("json"))
    {
        return Err("Choose a .json file.".into());
    }
    if path == state.root.join("settings.json") {
        return Err(
            "Choose a separate export file; application settings cannot be overwritten by export."
                .into(),
        );
    }
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Write;
        let bytes = serde_json::to_vec_pretty(&value).map_err(|_| "Cannot encode JSON.")?;
        let mut pending =
            tempfile::NamedTempFile::new_in(path.parent().ok_or("Choose a directory.")?)
                .map_err(|_| "Cannot create export file.")?;
        pending
            .write_all(&bytes)
            .map_err(|_| "Cannot write export file.")?;
        pending
            .as_file()
            .sync_all()
            .map_err(|_| "Cannot flush export file.")?;
        pending
            .persist(path)
            .map_err(|_| "Cannot save export file.")?;
        Ok(true)
    })
    .await
    .map_err(|_| "JSON export failed.".to_string())?
}
#[tauri::command]
pub fn window_fullscreen(window: tauri::WebviewWindow, enabled: bool) -> Result<bool, String> {
    window
        .set_fullscreen(enabled)
        .map_err(|_| "Cannot change fullscreen mode.")?;
    Ok(enabled)
}
