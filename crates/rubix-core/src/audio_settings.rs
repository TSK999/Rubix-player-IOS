use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EqPreset {
    pub id: String,
    pub name: String,
    pub gains: Vec<f64>,
    pub preamp: f64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AudioPreferences {
    pub speed: f64,
    pub preserve_pitch: bool,
    pub reverb_enabled: bool,
    pub reverb_mix: f64,
    pub reverb_preset: String,
    pub eq_enabled: bool,
    pub gains: Vec<f64>,
    pub preamp: f64,
    pub preset: String,
    pub custom_presets: Vec<EqPreset>,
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
impl Default for AudioPreferences {
    fn default() -> Self {
        Self {
            speed: 1.0,
            preserve_pitch: false,
            reverb_enabled: false,
            reverb_mix: 25.0,
            reverb_preset: "room".into(),
            eq_enabled: false,
            gains: vec![0.0; 10],
            preamp: 0.0,
            preset: "flat".into(),
            custom_presets: vec![],
            visualizer_enabled: true,
            visualizer_mode: "spectrum".into(),
            sensitivity: 1.0,
            attack: 35.0,
            decay: 240.0,
            peaks: false,
            color_mode: "artwork".into(),
            custom_color: "#F0A63C".into(),
            palette: vec!["#F0A63C".into(), "#83B9B2".into(), "#B798C3".into()],
            use_theme_color: false,
        }
    }
}
fn gains_valid(gains: &[f64], preamp: f64) -> bool {
    gains.len() == 10
        && gains
            .iter()
            .all(|v| v.is_finite() && (-12.0..=12.0).contains(v))
        && preamp.is_finite()
        && (-24.0..=0.0).contains(&preamp)
}
impl AudioPreferences {
    pub fn validate(&self) -> Result<(), String> {
        if !self.speed.is_finite()
            || !(0.5..=1.5).contains(&self.speed)
            || (self.speed * 20.0 - (self.speed * 20.0).round()).abs() > 0.00001
        {
            return Err("Speed must be 0.50–1.50 in 0.05 increments.".into());
        }
        if !self.reverb_mix.is_finite()
            || !(0.0..=100.0).contains(&self.reverb_mix)
            || !["room", "ambient"].contains(&self.reverb_preset.as_str())
        {
            return Err("Invalid reverb settings.".into());
        }
        if !gains_valid(&self.gains, self.preamp) {
            return Err(
                "EQ requires ten gains between -12 and +12 dB and a preamp between -24 and 0 dB."
                    .into(),
            );
        }
        if self.custom_presets.len() > 32
            || self.custom_presets.iter().any(|p| {
                p.name.trim().is_empty()
                    || p.name.len() > 120
                    || p.id.len() > 100
                    || !gains_valid(&p.gains, p.preamp)
            })
        {
            return Err("Invalid equalizer presets.".into());
        }
        if !["spectrum", "waveform", "minimal"].contains(&self.visualizer_mode.as_str())
            || !["artwork", "amber", "theme", "custom", "multicolor"]
                .contains(&self.color_mode.as_str())
        {
            return Err("Invalid visualizer mode.".into());
        }
        if !self.sensitivity.is_finite()
            || !(0.25..=3.0).contains(&self.sensitivity)
            || !self.attack.is_finite()
            || !(5.0..=200.0).contains(&self.attack)
            || !self.decay.is_finite()
            || !(50.0..=1000.0).contains(&self.decay)
        {
            return Err("Invalid visualizer sensitivity or timing.".into());
        }
        if self.custom_color.len() != 7
            || !self.custom_color.starts_with('#')
            || !self.custom_color[1..]
                .bytes()
                .all(|b| b.is_ascii_hexdigit())
        {
            return Err("Use a six-digit hexadecimal color.".into());
        }
        if !(3..=5).contains(&self.palette.len())
            || self
                .palette
                .iter()
                .any(|c| !crate::experience::color_valid(c))
        {
            return Err("Visualizer palettes need three to five hexadecimal colors.".into());
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn audio_settings_roundtrip_and_validation() {
        let mut settings = AudioPreferences::default();
        settings.eq_enabled = true;
        settings.gains[4] = 7.5;
        settings.preamp = -9.0;
        settings.custom_presets.push(EqPreset {
            id: "test".into(),
            name: "Saved".into(),
            gains: settings.gains.clone(),
            preamp: -9.0,
        });
        let restored: AudioPreferences =
            serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert!(restored.validate().is_ok());
        assert_eq!(restored.gains[4], 7.5);
        assert_eq!(restored.custom_presets.len(), 1);
        settings.gains[0] = 13.0;
        assert!(settings.validate().is_err());
        settings.gains[0] = 0.0;
        settings.custom_color = "#zz0000".into();
        assert!(settings.validate().is_err());
    }
    #[test]
    fn speed_defaults_upgrade_and_roundtrip_without_changing_eq() {
        let old: AudioPreferences =
            serde_json::from_str(r#"{"eqEnabled":true,"gains":[0,0,0,0,2,0,0,0,0,0]}"#).unwrap();
        assert_eq!(old.speed, 1.0);
        assert!(!old.preserve_pitch);
        assert!(!old.reverb_enabled);
        assert_eq!(old.gains[4], 2.0);
        let mut next = old;
        next.speed = 0.8;
        next.preserve_pitch = true;
        next.reverb_enabled = true;
        next.reverb_mix = 35.0;
        let restored: AudioPreferences =
            serde_json::from_str(&serde_json::to_string(&next).unwrap()).unwrap();
        assert_eq!(restored.speed, 0.8);
        assert!(restored.preserve_pitch);
        assert!(restored.validate().is_ok());
        next.speed = 0.81;
        assert!(next.validate().is_err());
        next.speed = 0.5;
        assert!(next.validate().is_ok());
        next.speed = 1.5;
        assert!(next.validate().is_ok());
    }
}
