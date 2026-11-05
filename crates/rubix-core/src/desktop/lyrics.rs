use super::{
    albums::{normalize, primary_artist, text},
    cache::hash,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Word {
    pub time: f64,
    pub end: Option<f64>,
    pub text: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Line {
    pub time: f64,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<Vec<Word>>,
}
pub fn parse_lrc(input: &str) -> Vec<Line> {
    if input.len() > 1024 * 1024 {
        return vec![];
    }
    let mut rows = vec![];
    let mut offset = 0_i64;
    for raw in input.lines().take(20000) {
        let mut rest = raw.trim_start_matches('\u{feff}').trim();
        let mut stamps = vec![];
        while let Some(end) = rest
            .strip_prefix('[')
            .and_then(|r| r.find(']').map(|p| p + 1))
        {
            let tag = &rest[1..end];
            rest = &rest[end + 1..];
            if let Some(v) = tag
                .strip_prefix("offset:")
                .and_then(|v| v.trim().parse::<i64>().ok())
            {
                offset = v.clamp(-3600000, 3600000);
            } else if let Some((m, s)) = tag.split_once(':') {
                if m.len() >= 2
                    && m.chars().all(|c| c.is_ascii_digit())
                    && s.chars().all(|c| c.is_ascii_digit() || c == '.')
                {
                    if let (Ok(min), Ok(sec)) = (m.parse::<u32>(), s.parse::<f64>()) {
                        if min < 1440 && sec.is_finite() && (0.0..60.0).contains(&sec) {
                            stamps.push((min as f64 * 60.0 + sec) * 1000.0);
                        }
                    }
                }
            }
        }
        for stamp in stamps {
            rows.push((stamp.round() as i64, rest.trim().to_string()));
        }
    }
    let mut grouped: BTreeMap<i64, Vec<String>> = BTreeMap::new();
    for (stamp, text) in rows {
        let values = grouped.entry((stamp + offset).max(0)).or_default();
        if !values.contains(&text) {
            values.push(text);
        }
    }
    grouped
        .into_iter()
        .map(|(ms, values)| Line {
            time: ms as f64 / 1000.0,
            text: values.into_iter().collect::<Vec<_>>().join("\n"),
            words: None,
        })
        .collect()
}
pub fn recording_key(song: &Value, duration: f64) -> String {
    hash(&format!(
        "{}|{}|{}|{}|{}",
        text(song, "musicBrainzId"),
        normalize(&text(song, "title")),
        normalize(&text(song, "artist")),
        normalize(&text(song, "album")),
        duration.round()
    ))
}
pub fn matches(song: &Value, duration: f64, result: &Value) -> bool {
    let actual = result
        .get("duration")
        .and_then(Value::as_f64)
        .unwrap_or(-1000.0);
    normalize(&text(song, "title")) == normalize(&text(result, "trackName"))
        && primary_artist(&text(song, "artist")) == primary_artist(&text(result, "artistName"))
        && (text(song, "album").is_empty()
            || normalize(&text(song, "album")) == normalize(&text(result, "albumName")))
        && actual.is_finite()
        && duration.is_finite()
        && (duration - actual).abs() <= 2.0
        && duration > 0.0
}
pub fn best_match(song: &Value, duration: f64, items: &[Value]) -> Option<Value> {
    let mut items: Vec<_> = items
        .iter()
        .filter(|v| matches(song, duration, v))
        .collect();
    items.sort_by(|a, b| {
        let a_sync = !parse_lrc(&text(a, "syncedLyrics")).is_empty();
        let b_sync = !parse_lrc(&text(b, "syncedLyrics")).is_empty();
        b_sync
            .cmp(&a_sync)
            .then_with(|| {
                (a["duration"].as_f64().unwrap_or(0.0) - duration)
                    .abs()
                    .total_cmp(&(b["duration"].as_f64().unwrap_or(0.0) - duration).abs())
            })
            .then_with(|| a["id"].as_u64().cmp(&b["id"].as_u64()))
    });
    items.first().map(|v| (*v).clone())
}
