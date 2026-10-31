//! Launch colors are derived from the same persisted preferences and preset data as React.
use crate::{
    config::Preferences,
    experience::{color_valid, contrast, Theme},
};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchTheme {
    pub theme: Theme,
    pub background: String,
    pub text: String,
    pub text_muted: String,
}

pub fn resolve_theme(preferences: &Preferences) -> LaunchTheme {
    let presets: Vec<Theme> = serde_json::from_str(include_str!(
        "../../../src/services/theme/presets.json"
    ))
    .expect("Bundled theme data must be valid");
    let appearance = &preferences.experience.appearance;
    let theme = presets
        .iter()
        .find(|t| t.id == appearance.active_theme)
        .or_else(|| {
            appearance.themes.iter().find(|t| {
                t.id == appearance.active_theme && t.validate().is_ok()
            })
        })
        .unwrap_or(&presets[0])
        .clone();
    let wallpaper = &preferences.experience.fullscreen.layout.background;
    let background = if ["solid", "image", "animated"].contains(&wallpaper.mode.as_str())
        && color_valid(&wallpaper.color)
    {
        wallpaper.color.clone()
    } else {
        theme.colors.background.clone()
    };
    let readable = |color: &str| {
        if contrast(color, &background) >= 4.5 {
            color.to_owned()
        } else if contrast("#191919", &background) >= contrast("#F2F0EC", &background) {
            "#191919".into()
        } else {
            "#F2F0EC".into()
        }
    };
    LaunchTheme {
        text: readable(&theme.colors.text),
        text_muted: readable(&theme.colors.text_muted),
        theme,
        background,
    }
}

/// This is injected before parsing the local document. No server address or credentials.
pub fn initialization_script(preferences: &Preferences, has_saved_server: bool) -> String {
    let data = serde_json::json!({
        "preferences": preferences, "hasSavedServer": has_saved_server,
        "appearance": resolve_theme(preferences),
    });
    format!(
        "if (window.top === window && (location.origin === 'http://tauri.localhost' || location.origin === 'https://tauri.localhost' || location.origin === 'tauri://localhost' || location.origin === 'http://127.0.0.1:1420')) {{ Object.defineProperty(window, '__RUBIX_STARTUP__', {{value: {}, configurable: false, writable: false}}); }}",
        data
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resolves_shared_presets_and_custom_colors_without_using_the_accent_as_background() {
        let mut p = Preferences::default();
        for (id, background) in [("amber", "#191919"), ("midnight", "#111820"), ("graphite", "#191B1D"), ("forest", "#141B17")] {
            p.experience.appearance.active_theme = id.into();
            assert_eq!(resolve_theme(&p).background, background);
        }
        let mut custom = resolve_theme(&Preferences::default()).theme;
        custom.id = "my-theme".into();
        custom.colors.accent = "#55AAFF".into();
        p.experience.appearance.themes = vec![custom.clone()];
        p.experience.appearance.active_theme = custom.id.clone();
        assert_eq!(resolve_theme(&p).background, "#191919");
        custom.colors.background = "#101318".into();
        p.experience.appearance.themes = vec![custom];
        assert_eq!(resolve_theme(&p).background, "#101318");
    }
    #[test]
    fn uses_wallpaper_fallback_and_accessible_text_without_loading_a_wallpaper() {
        let mut p = Preferences::default();
        for mode in ["solid", "image", "animated"] {
            p.experience.fullscreen.layout.background.mode = mode.into();
            p.experience.fullscreen.layout.background.color = "#F0EDE5".into();
            let theme = resolve_theme(&p);
            assert_eq!(theme.background, "#F0EDE5");
            assert!(contrast(&theme.text, &theme.background) >= 4.5);
            assert!(contrast(&theme.text_muted, &theme.background) >= 4.5);
        }
    }
    #[test]
    fn invalid_theme_falls_back_and_injected_data_excludes_server_credentials() {
        let mut p = Preferences::default();
        p.experience.appearance.active_theme = "missing".into();
        assert_eq!(resolve_theme(&p).background, "#191919");
        let script = initialization_script(&p, true);
        assert!(!script.contains("password"));
        assert!(!script.contains("username"));
        assert!(!script.contains("serverUrl"));
    }
    #[test]
    fn next_launch_uses_the_canonical_saved_settings_and_invalid_data_uses_defaults() {
        let root = tempfile::tempdir().unwrap();
        let mut config = crate::config::Config::default();
        config.preferences.experience.appearance.active_theme = "midnight".into();
        config.save(root.path()).unwrap();
        let loaded = crate::config::Config::load(root.path());
        assert_eq!(resolve_theme(&loaded.preferences).background, "#111820");
        config.preferences.experience.appearance.active_theme = "unavailable".into();
        config.save(root.path()).unwrap();
        let invalid = crate::config::Config::load(root.path());
        assert_eq!(resolve_theme(&invalid.preferences).background, "#191919");
        assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 1);
    }
}
