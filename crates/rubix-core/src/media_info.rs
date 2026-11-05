use serde::Serialize;

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryInfo {
    pub track_id: String,
    pub request_quality: String,
    pub content_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub codec: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sample_rate: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bit_depth: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channels: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frame_bitrate: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
}

/// Only header facts are reported. A requested bitrate is never treated as a measurement.
pub fn inspect_prefix(bytes: &[u8], info: &mut DeliveryInfo) {
    if bytes.starts_with(b"fLaC") && bytes.len() >= 42 && bytes[4] & 0x7f == 0 {
        let packed = u64::from_be_bytes(bytes[18..26].try_into().unwrap());
        let rate = (packed >> 44) as u32;
        if rate == 0 {
            return;
        }
        info.codec = Some("FLAC".into());
        info.sample_rate = Some(rate);
        info.channels = Some(((packed >> 41) & 7) as u8 + 1);
        info.bit_depth = Some(((packed >> 36) & 31) as u8 + 1);
        let samples = packed & 0xfffffffff;
        if samples > 0 {
            info.duration = Some(samples as f64 / rate as f64);
        }
        return;
    }
    // Do not reinterpret compressed bytes from another declared format as MP3
    // merely because a short sync-like sequence occurs inside that payload.
    let mime = info.content_type.split(';').next().unwrap_or("").trim();
    if !matches!(
        mime,
        "" | "audio/mpeg" | "audio/mp3" | "audio/x-mp3" | "application/octet-stream"
    ) {
        return;
    }
    let offset = if bytes.starts_with(b"ID3") && bytes.len() >= 10 {
        10 + bytes[6..10]
            .iter()
            .fold(0usize, |size, b| (size << 7) | (*b as usize & 0x7f))
    } else {
        0
    };
    for frame in bytes
        .get(offset..)
        .unwrap_or_default()
        .windows(4)
        .take(4096)
    {
        let h = u32::from_be_bytes(frame.try_into().unwrap());
        if h & 0xffe00000 != 0xffe00000 {
            continue;
        }
        let version = (h >> 19) & 3;
        let layer = (h >> 17) & 3;
        let bitrate = (h >> 12) & 15;
        let frequency = (h >> 10) & 3;
        if version == 1 || layer != 1 || bitrate == 0 || bitrate == 15 || frequency == 3 {
            continue;
        }
        let rates = [44100, 48000, 32000];
        let divider = if version == 3 {
            1
        } else if version == 2 {
            2
        } else {
            4
        };
        let table = if version == 3 {
            [
                0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
            ]
        } else {
            [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
        };
        info.codec = Some("MP3".into());
        info.sample_rate = Some(rates[frequency as usize] / divider);
        info.channels = Some(if (h >> 6) & 3 == 3 { 1 } else { 2 });
        info.frame_bitrate = Some(table[bitrate as usize]);
        return;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_real_flac_streaminfo_fields_without_guessing_bitrate() {
        let mut bytes = vec![0; 42];
        bytes[..4].copy_from_slice(b"fLaC");
        bytes[7] = 34;
        let packed = (48000u64 << 44) | (1u64 << 41) | (23u64 << 36) | 96000;
        bytes[18..26].copy_from_slice(&packed.to_be_bytes());
        let mut info = DeliveryInfo::default();
        inspect_prefix(&bytes, &mut info);
        assert_eq!(info.sample_rate, Some(48000));
        assert_eq!(info.channels, Some(2));
        assert_eq!(info.bit_depth, Some(24));
        assert_eq!(info.duration, Some(2.0));
        assert_eq!(info.frame_bitrate, None);
    }
    #[test]
    fn reads_mp3_frame_header_and_leaves_unknown_values_absent() {
        let mut info = DeliveryInfo::default();
        inspect_prefix(&[0xff, 0xfb, 0x90, 0x00], &mut info);
        assert_eq!(info.codec.as_deref(), Some("MP3"));
        assert_eq!(info.sample_rate, Some(44100));
        assert_eq!(info.frame_bitrate, Some(128));
        assert_eq!(info.bit_depth, None);
        let mut unknown = DeliveryInfo::default();
        inspect_prefix(b"not an audio header", &mut unknown);
        assert!(unknown.codec.is_none());
        let mut other_format = DeliveryInfo {
            content_type: "audio/ogg".into(),
            ..Default::default()
        };
        inspect_prefix(&[0xff, 0xfb, 0x90, 0x00], &mut other_format);
        assert!(other_format.codec.is_none());
    }
}
