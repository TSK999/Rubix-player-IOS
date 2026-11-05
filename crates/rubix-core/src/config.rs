use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    pub url: String,
    pub username: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    pub volume: f64,
    pub stream_quality: String,
    pub compact: bool,
    pub interface_scale: f64,
    pub minimize_to_tray: bool,
    pub sidebar_collapsed: bool,
    pub preload_next: bool,
    pub audio: crate::audio_settings::AudioPreferences,
    pub experience: crate::experience::ExperiencePreferences,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            volume: 0.75,
            stream_quality: "original".into(),
            compact: false,
            interface_scale: 1.0,
            minimize_to_tray: false,
            sidebar_collapsed: false,
            preload_next: true,
            audio: crate::audio_settings::AudioPreferences::default(),
            experience: crate::experience::ExperiencePreferences::default(),
        }
    }
}

impl Preferences {
    pub fn validate(&self) -> Result<(), String> {
        self.audio.validate()?;
        self.experience.validate()?;
        if !self.volume.is_finite() || !(0.0..=1.0).contains(&self.volume) {
            return Err("Volume must be between 0 and 100%.".into());
        }
        if !self.interface_scale.is_finite() || !(0.85..=1.2).contains(&self.interface_scale) {
            return Err("Interface scale must be between 85 and 120%.".into());
        }
        if !["original", "320", "192", "128"].contains(&self.stream_quality.as_str()) {
            return Err("Invalid streaming quality.".into());
        }
        Ok(())
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub server: Option<ServerConfig>,
    pub preferences: Preferences,
}

impl Config {
    pub fn load(root: &Path) -> Self {
        fs::read(root.join("settings.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<Self>(&b).ok())
            .filter(|c| c.preferences.validate().is_ok())
            .unwrap_or_default()
    }

    pub fn save(&self, root: &Path) -> Result<(), String> {
        fs::create_dir_all(root).map_err(|_| "Cannot create the settings directory.")?;
        let bytes = serde_json::to_vec_pretty(self).map_err(|_| "Cannot encode settings.")?;
        let mut pending = tempfile::NamedTempFile::new_in(root)
            .map_err(|_| "Cannot create the settings file.")?;
        pending
            .write_all(&bytes)
            .map_err(|_| "Cannot save settings.")?;
        pending
            .as_file()
            .sync_all()
            .map_err(|_| "Cannot flush settings to disk.")?;
        // Persist replaces the previous file atomically on Windows and Unix.
        pending
            .persist(root.join("settings.json"))
            .map_err(|_| "Cannot replace settings.")?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_round_trip_without_credentials() {
        let temp = tempfile::tempdir().unwrap();
        let mut config = Config::default();
        config.server = Some(ServerConfig {
            url: "http://localhost:4533/".into(),
            username: "listener".into(),
        });
        config.preferences.volume = 0.42;
        config.save(temp.path()).unwrap();
        let stored = fs::read_to_string(temp.path().join("settings.json")).unwrap();
        assert!(!stored.contains("password"));
        assert!(!stored.contains("token"));
        assert_eq!(Config::load(temp.path()).preferences.volume, 0.42);
    }
    #[test]
    fn rejects_invalid_preferences() {
        let mut p = Preferences::default();
        p.stream_quality = "something-else".into();
        assert!(p.validate().is_err());
        p = Preferences::default();
        p.volume = f64::NAN;
        assert!(p.validate().is_err());
    }
    #[test]
    fn upgrades_v010_settings_without_losing_server_or_preferences() {
        let config:Config=serde_json::from_str(r#"{"server":{"url":"http://localhost:4533/","username":"listener"},"preferences":{"volume":0.42,"compact":true}}"#).unwrap();
        assert_eq!(config.server.unwrap().username, "listener");
        assert_eq!(config.preferences.volume, 0.42);
        assert!(config.preferences.compact);
        assert_eq!(config.preferences.audio.color_mode, "artwork");
        assert_eq!(config.preferences.audio.gains.len(), 10);
    }
}
