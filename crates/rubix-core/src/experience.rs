use serde::{Deserialize, Serialize};

pub fn color_valid(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit())
}
fn finite(v: f64, min: f64, max: f64) -> bool {
    v.is_finite() && (min..=max).contains(&v)
}
fn named(id: &str, name: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && !name.trim().is_empty()
        && name.len() <= 160
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThemeColors {
    pub background: String,
    pub sidebar: String,
    pub surface: String,
    pub border: String,
    pub accent: String,
    pub hover: String,
    pub text: String,
    pub text_muted: String,
    pub progress: String,
    pub visualizer: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Theme {
    pub id: String,
    pub name: String,
    pub colors: ThemeColors,
}
fn luminance(color: &str) -> f64 {
    let channel = |i| {
        let n = u8::from_str_radix(&color[i..i + 2], 16).unwrap() as f64 / 255.0;
        if n <= 0.04045 {
            n / 12.92
        } else {
            ((n + 0.055) / 1.055).powf(2.4)
        }
    };
    channel(1) * 0.2126 + channel(3) * 0.7152 + channel(5) * 0.0722
}
pub fn contrast(a: &str, b: &str) -> f64 {
    let a = luminance(a);
    let b = luminance(b);
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}
impl Theme {
    pub fn validate(&self) -> Result<(), String> {
        let c = &self.colors;
        if !named(&self.id, &self.name)
            || [
                &c.background,
                &c.sidebar,
                &c.surface,
                &c.border,
                &c.accent,
                &c.hover,
                &c.text,
                &c.text_muted,
                &c.progress,
                &c.visualizer,
            ]
            .iter()
            .any(|v| !color_valid(v))
        {
            return Err("Themes require a name and six-digit hexadecimal colors.".into());
        }
        if [&c.background, &c.sidebar, &c.surface, &c.hover]
            .iter()
            .any(|bg| contrast(&c.text, bg) < 4.5 || contrast(&c.text_muted, bg) < 4.5)
            || contrast(&c.accent, &c.background) < 3.0
            || contrast(&c.progress, &c.background) < 3.0
            || contrast(&c.visualizer, &c.background) < 3.0
        {
            return Err("Increase theme contrast: text needs 4.5:1 and accents need 3:1 against the background.".into());
        }
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Appearance {
    pub active_theme: String,
    pub themes: Vec<Theme>,
}
impl Default for Appearance {
    fn default() -> Self {
        Self {
            active_theme: "amber".into(),
            themes: vec![],
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DiscordPreferences {
    pub enabled: bool,
    pub application_id: String,
    pub icon_asset: String,
}
impl Default for DiscordPreferences {
    fn default() -> Self {
        Self {
            enabled: false,
            application_id: String::new(),
            icon_asset: String::new(),
        }
    }
}
impl DiscordPreferences {
    pub fn validate(&self) -> Result<(), String> {
        if (!self.application_id.is_empty()
            && (!(17..=20).contains(&self.application_id.len())
                || !self.application_id.bytes().all(|b| b.is_ascii_digit())))
            || self.icon_asset.len() > 128
            || !self
                .icon_asset
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            || self.enabled && self.application_id.is_empty()
        {
            return Err("Enter a valid Discord application ID; asset keys may only contain letters, digits, underscores, and hyphens.".into());
        }
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Background {
    pub mode: String,
    pub asset: Option<String>,
    pub color: String,
    pub fit: String,
    pub position: String,
    pub x: f64,
    pub y: f64,
    pub blur: f64,
    pub brightness: f64,
    pub dimming: f64,
    pub saturation: f64,
    pub opacity: f64,
    pub paused: bool,
}
impl Default for Background {
    fn default() -> Self {
        Self {
            mode: "default".into(),
            asset: None,
            color: "#191919".into(),
            fit: "cover".into(),
            position: "center".into(),
            x: 50.0,
            y: 50.0,
            blur: 0.0,
            brightness: 70.0,
            dimming: 45.0,
            saturation: 100.0,
            opacity: 100.0,
            paused: false,
        }
    }
}
pub fn asset_id_valid(id: &str) -> bool {
    let Some((name, extension)) = id.rsplit_once('.') else {
        return false;
    };
    name.len() == 32
        && name.bytes().all(|b| b.is_ascii_hexdigit())
        && ["png", "jpg", "gif"].contains(&extension)
}
impl Background {
    pub fn validate(&self) -> Result<(), String> {
        if !["default", "artwork", "solid", "image", "animated"].contains(&self.mode.as_str())
            || !color_valid(&self.color)
            || !["cover", "contain", "stretch"].contains(&self.fit.as_str())
            || !["center", "top", "bottom", "custom"].contains(&self.position.as_str())
            || self.asset.as_ref().is_some_and(|a| !asset_id_valid(a))
            || !finite(self.x, 0.0, 100.0)
            || !finite(self.y, 0.0, 100.0)
            || !finite(self.blur, 0.0, 40.0)
            || !finite(self.brightness, 20.0, 100.0)
            || !finite(self.dimming, 0.0, 90.0)
            || !finite(self.saturation, 0.0, 150.0)
            || !finite(self.opacity, 0.0, 100.0)
        {
            return Err("Invalid fullscreen background settings.".into());
        }
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Controls {
    pub volume: bool,
    pub queue: bool,
    pub speed: bool,
    pub equalizer: bool,
    pub reverb: bool,
    pub visualizer: bool,
    pub audio_info: bool,
}
impl Default for Controls {
    fn default() -> Self {
        Self {
            volume: true,
            queue: true,
            speed: true,
            equalizer: true,
            reverb: true,
            visualizer: true,
            audio_info: false,
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Layout {
    pub kind: String,
    pub background: Background,
    pub artwork_size: f64,
    pub artwork_radius: f64,
    pub artwork_position: String,
    pub text_align: String,
    pub visualizer_position: String,
    pub visualizer_height: f64,
    pub controls: Controls,
}
impl Default for Layout {
    fn default() -> Self {
        Self {
            kind: "artwork".into(),
            background: Background::default(),
            artwork_size: 420.0,
            artwork_radius: 6.0,
            artwork_position: "left".into(),
            text_align: "left".into(),
            visualizer_position: "below".into(),
            visualizer_height: 130.0,
            controls: Controls::default(),
        }
    }
}
impl Layout {
    pub fn validate(&self) -> Result<(), String> {
        self.background.validate()?;
        if !["minimal", "artwork", "spectrum", "animated"].contains(&self.kind.as_str())
            || !finite(self.artwork_size, 160.0, 720.0)
            || !finite(self.artwork_radius, 0.0, 60.0)
            || !finite(self.visualizer_height, 60.0, 480.0)
            || !["left", "center", "right"].contains(&self.artwork_position.as_str())
            || !["left", "center", "right"].contains(&self.text_align.as_str())
            || !["above", "below"].contains(&self.visualizer_position.as_str())
        {
            return Err("Invalid fullscreen layout.".into());
        }
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualizerPreset {
    pub visualizer_enabled: bool,
    pub visualizer_mode: String,
    pub sensitivity: f64,
    pub attack: f64,
    pub decay: f64,
    pub peaks: bool,
    pub color_mode: String,
    pub custom_color: String,
    pub palette: Vec<String>,
    pub use_theme_color: bool,
}
impl VisualizerPreset {
    pub fn validate(&self) -> Result<(), String> {
        let mut a = crate::audio_settings::AudioPreferences::default();
        a.visualizer_mode = self.visualizer_mode.clone();
        a.sensitivity = self.sensitivity;
        a.attack = self.attack;
        a.decay = self.decay;
        a.color_mode = self.color_mode.clone();
        a.custom_color = self.custom_color.clone();
        a.palette = self.palette.clone();
        a.validate()
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FullscreenPreset {
    pub id: String,
    pub name: String,
    pub layout: Layout,
    pub visualizer: VisualizerPreset,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FullscreenPreferences {
    pub layout: Layout,
    pub shortcut: String,
    pub auto_hide: bool,
    pub hide_after: u32,
    pub active_preset: String,
    pub presets: Vec<FullscreenPreset>,
}
impl Default for FullscreenPreferences {
    fn default() -> Self {
        Self {
            layout: Layout::default(),
            shortcut: "F11".into(),
            auto_hide: false,
            hide_after: 5,
            active_preset: "artwork".into(),
            presets: vec![],
        }
    }
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ExperiencePreferences {
    pub appearance: Appearance,
    pub fullscreen: FullscreenPreferences,
    pub discord: DiscordPreferences,
}
impl ExperiencePreferences {
    pub fn validate(&self) -> Result<(), String> {
        self.discord.validate()?;
        self.fullscreen.layout.validate()?;
        if self.appearance.themes.len() > 32
            || self.appearance.active_theme.len() > 80
            || self.fullscreen.presets.len() > 32
            || !(2..=30).contains(&self.fullscreen.hide_after)
            || !["F11", "Ctrl+Shift+F", "Ctrl+Alt+F"].contains(&self.fullscreen.shortcut.as_str())
            || self.fullscreen.active_preset.len() > 80
        {
            return Err("Invalid appearance or player preferences.".into());
        }
        let mut ids = std::collections::HashSet::new();
        for theme in &self.appearance.themes {
            theme.validate()?;
            if ["amber", "graphite", "midnight", "forest"].contains(&theme.id.as_str())
                || !ids.insert(&theme.id)
            {
                return Err("Custom theme IDs must be unique.".into());
            }
        }
        if !["amber", "graphite", "midnight", "forest"]
            .contains(&self.appearance.active_theme.as_str())
            && !ids.contains(&self.appearance.active_theme)
        {
            return Err("The active theme is unavailable.".into());
        }
        ids.clear();
        for p in &self.fullscreen.presets {
            if !named(&p.id, &p.name) || !ids.insert(&p.id) {
                return Err("Invalid fullscreen preset.".into());
            }
            p.layout.validate()?;
            p.visualizer.validate()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frontend_preferences_roundtrip_with_layouts_and_credentials_outside_preferences() {
        let bytes = include_bytes!("../../../tests/fixtures/preferences-v030.json");
        let p: crate::config::Preferences = serde_json::from_slice(bytes).unwrap();
        p.validate().unwrap();
        let stored = serde_json::to_string(&p).unwrap();
        assert!(!stored.contains("password"));
        let restored: crate::config::Preferences = serde_json::from_str(&stored).unwrap();
        assert_eq!(restored.audio.speed, 1.0);
        assert_eq!(restored.experience.fullscreen.layout.artwork_size, 420.0);
        assert!(!restored.experience.discord.enabled);
    }
    #[test]
    fn rejects_unsafe_theme_background_and_discord_data() {
        let mut p = ExperiencePreferences::default();
        p.fullscreen.layout.background.asset = Some("../../settings.json".into());
        assert!(p.validate().is_err());
        p = ExperiencePreferences::default();
        p.discord.enabled = true;
        assert!(p.validate().is_err());
        p.discord.application_id = "123456789012345678".into();
        assert!(p.validate().is_ok());
        p.discord.icon_asset = "https://private.local/image".into();
        assert!(p.validate().is_err());
    }
    #[test]
    fn v020_audio_and_connection_settings_are_preserved() {
        let mut old: serde_json::Value = serde_json::from_slice(include_bytes!(
            "../../../tests/fixtures/preferences-v030.json"
        ))
        .unwrap();
        old.as_object_mut().unwrap().remove("experience");
        for name in [
            "speed",
            "preservePitch",
            "reverbEnabled",
            "reverbMix",
            "reverbPreset",
            "palette",
            "useThemeColor",
        ] {
            old["audio"].as_object_mut().unwrap().remove(name);
        }
        old["audio"]["eqEnabled"] = serde_json::json!(true);
        old["audio"]["gains"][3] = serde_json::json!(4.5);
        let config:crate::config::Config=serde_json::from_value(serde_json::json!({"server":{"url":"https://music.example/","username":"listener"},"preferences":old})).unwrap();
        config.preferences.validate().unwrap();
        assert_eq!(config.server.unwrap().username, "listener");
        assert_eq!(config.preferences.audio.gains[3], 4.5);
        assert_eq!(config.preferences.volume, 0.6);
        assert_eq!(config.preferences.audio.speed, 1.0);
    }
}
