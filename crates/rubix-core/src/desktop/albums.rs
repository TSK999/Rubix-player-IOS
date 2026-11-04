use super::cache::hash;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
pub fn text(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string()
}
pub fn normalize(value: &str) -> String {
    value
        .chars()
        .flat_map(char::to_lowercase)
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
pub fn primary_artist(value: &str) -> String {
    let lower = value.to_lowercase();
    let end = [" feat.", " feat ", " featuring ", " ft.", " ft "]
        .iter()
        .filter_map(|p| lower.find(p))
        .min()
        .unwrap_or(value.len());
    normalize(value.get(..end).unwrap_or(value))
}
pub fn mbid(value: &str) -> Option<String> {
    uuid::Uuid::parse_str(value).ok().map(|id| id.to_string())
}
fn array<'a>(value: &'a Value, key: &str) -> Vec<&'a Value> {
    value
        .get(key)
        .and_then(Value::as_array)
        .map(|v| v.iter().collect())
        .unwrap_or_default()
}
pub fn explicit_release(value: &Value) -> Option<String> {
    for key in ["musicBrainzReleaseId", "mbzAlbumId", "releaseId"] {
        if let Some(id) = mbid(&text(value, key)) {
            return Some(id);
        }
    }
    let ids: BTreeSet<_> = array(value, "song")
        .into_iter()
        .filter_map(explicit_release)
        .collect();
    if ids.len() == 1 {
        ids.into_iter().next()
    } else {
        None
    }
}
pub fn album_artist(value: &Value) -> String {
    let names: Vec<_> = array(value, "albumArtists")
        .iter()
        .map(|v| text(v, "name"))
        .filter(|n| !n.is_empty())
        .collect();
    if !names.is_empty() {
        return names.join(" & ");
    }
    let explicit = text(value, "albumArtist");
    if !explicit.is_empty() {
        return explicit;
    }
    let tracks = array(value, "song");
    let names: BTreeSet<_> = tracks
        .iter()
        .map(|t| text(t, "albumArtist"))
        .filter(|v| !v.is_empty())
        .collect();
    if names.len() == 1 {
        return names.into_iter().next().unwrap_or_default();
    }
    let mut credits: BTreeMap<String, String> = BTreeMap::new();
    for track in tracks {
        let artist = text(track, "artist");
        if !artist.is_empty() {
            credits
                .entry(primary_artist(&artist))
                .or_insert_with(|| strip_feature(&artist));
        }
    }
    if credits.len() == 1 {
        return credits.into_values().next().unwrap_or_default();
    }
    if value.get("isCompilation").and_then(Value::as_bool) == Some(true) {
        return "Various Artists".into();
    }
    strip_feature(&text(value, "artist"))
}
fn strip_feature(value: &str) -> String {
    let lower = value.to_lowercase();
    let end = [" feat.", " feat ", " featuring ", " ft.", " ft "]
        .iter()
        .filter_map(|p| lower.find(p))
        .min()
        .unwrap_or(value.len());
    value.get(..end).unwrap_or(value).trim().to_string()
}
fn fallback(value: &Value) -> String {
    let artist = normalize(&album_artist(value));
    let title = normalize(&text(value, "name"));
    let year = value.get("year").and_then(Value::as_u64).unwrap_or(0);
    let edition = ["albumVersion", "version", "releaseComment", "edition"]
        .iter()
        .map(|k| normalize(&text(value, k)))
        .filter(|v| !v.is_empty())
        .collect::<Vec<_>>()
        .join("|");
    // Generic OpenSubsonic musicBrainzId is deliberately not treated as a release
    // ID. Provider lookup verifies its entity type before adding releaseId.
    if title.is_empty()
        || artist.is_empty()
        || year == 0
        || ["various artists", "unknown artist", "va"].contains(&artist.as_str())
    {
        return format!("source:{}", text(value, "id"));
    }
    format!("tags:{title}|{artist}|{year}|{edition}")
}
// Cache identity follows meaningful source tags, never favorite/play-count changes.
pub fn source_fingerprint(album: &Value) -> String {
    let mut tracks: Vec<_> = array(album, "song")
        .into_iter()
        .map(|s| {
            json!([
                text(s, "id"),
                text(s, "title"),
                text(s, "artist"),
                text(s, "musicBrainzId"),
                s["discNumber"],
                s["track"],
                s["duration"]
            ])
        })
        .collect();
    tracks.sort_by_key(Value::to_string);
    hash(
        &json!([
            text(album, "name"),
            album_artist(album),
            album["year"],
            text(album, "albumVersion"),
            text(album, "version"),
            text(album, "releaseComment"),
            text(album, "edition"),
            text(album, "musicBrainzId"),
            tracks
        ])
        .to_string(),
    )
}
pub fn copy_verified_identity(old: &Value, next: &mut Value) {
    if source_fingerprint(old) != source_fingerprint(next) {
        return;
    }
    if let Some(release) = explicit_release(next) {
        if Some(release) != explicit_release(old) {
            return;
        }
    }
    for key in [
        "verifiedReleaseId",
        "musicBrainzReleaseId",
        "releaseGroupId",
        "releaseType",
        "enrichedAlbumArtist",
    ] {
        if next.get(key).is_none() {
            if let Some(value) = old.get(key) {
                next[key] = value.clone();
            }
        }
    }
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Overrides {
    pub groups: BTreeMap<String, Vec<String>>,
    pub split: BTreeSet<String>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Catalog {
    pub sync_revision: u64,
    pub favorite_revision: u64,
    pub ranks: BTreeMap<String, Vec<String>>,
    pub raw: Vec<Value>,
    pub artists: Vec<Value>,
    pub albums: Vec<Value>,
    pub source_to_logical: BTreeMap<String, String>,
    pub aliases: BTreeMap<String, String>,
    pub overrides: Overrides,
    pub history: Vec<Overrides>,
    pub ambiguous: Vec<Value>,
    pub refreshed_at: u64,
}
impl Catalog {
    pub fn reconcile(&mut self) {
        let previous = self.source_to_logical.clone();
        let mut forced = BTreeMap::new();
        for (key, ids) in &self.overrides.groups {
            for id in ids {
                forced.insert(id.clone(), format!("manual:{key}"));
            }
        }
        let mut groups: BTreeMap<String, Vec<&Value>> = BTreeMap::new();
        for source in &self.raw {
            let id = text(source, "id");
            let key = if let Some(key) = forced.get(&id) {
                key.clone()
            } else if self.overrides.split.contains(&id) {
                format!("source:{id}")
            } else if let Some(release) = explicit_release(source) {
                format!("release:{release}")
            } else {
                fallback(source)
            };
            groups.entry(key).or_default().push(source);
        }
        let mut albums = vec![];
        let mut mappings = BTreeMap::new();
        let mut used = BTreeSet::new();
        for (key, mut sources) in groups {
            sources.sort_by_key(|v| text(v, "id"));
            let ids: Vec<_> = sources.iter().map(|v| text(v, "id")).collect();
            let existing: BTreeSet<_> = ids
                .iter()
                .filter_map(|id| previous.get(id))
                .filter(|logical| {
                    self.aliases
                        .get(*logical)
                        .map(|anchor| {
                            ids.contains(anchor)
                                || !self.raw.iter().any(|a| text(a, "id") == *anchor)
                        })
                        .unwrap_or(true)
                })
                .cloned()
                .collect();
            let logical = existing
                .into_iter()
                .find(|id| !used.contains(id))
                .unwrap_or_else(|| format!("la:{}", hash(&key)));
            used.insert(logical.clone());
            self.aliases
                .entry(logical.clone())
                .or_insert_with(|| ids[0].clone());
            for id in &ids {
                mappings.insert(id.clone(), logical.clone());
            }
            let mut album = sources[0].clone();
            let mut songs = BTreeMap::new();
            for source in &sources {
                for song in array(source, "song") {
                    let id = text(song, "id");
                    if !id.is_empty() {
                        songs.entry(id).or_insert_with(|| song.clone());
                    }
                }
            }
            let mut songs: Vec<Value> = songs.into_values().collect();
            songs.sort_by(|a, b| {
                a["discNumber"]
                    .as_u64()
                    .unwrap_or(1)
                    .cmp(&b["discNumber"].as_u64().unwrap_or(1))
                    .then_with(|| {
                        a["track"]
                            .as_u64()
                            .unwrap_or(u64::MAX)
                            .cmp(&b["track"].as_u64().unwrap_or(u64::MAX))
                    })
                    .then_with(|| normalize(&text(a, "title")).cmp(&normalize(&text(b, "title"))))
                    .then_with(|| text(a, "id").cmp(&text(b, "id")))
            });
            if text(&album, "coverArt").is_empty() {
                if let Some(art) = sources.iter().find(|s| !text(s, "coverArt").is_empty()) {
                    album["coverArt"] = art["coverArt"].clone();
                }
            }
            if let Some(created) = sources
                .iter()
                .map(|s| text(s, "created"))
                .max()
                .filter(|s| !s.is_empty())
            {
                album["created"] = json!(created);
            }
            let inferred =
                text(&album, "albumArtist").is_empty() && array(&album, "albumArtists").is_empty();
            let artist = if inferred {
                sources
                    .iter()
                    .map(|s| text(s, "enrichedAlbumArtist"))
                    .find(|s| !s.is_empty())
                    .unwrap_or_else(|| album_artist(&album))
            } else {
                album_artist(&album)
            };
            album["albumArtistInferred"] = json!(inferred);
            if album["year"].as_u64().unwrap_or(0) == 0 {
                if let Some(year) = sources
                    .iter()
                    .filter_map(|s| s["year"].as_u64())
                    .find(|y| *y > 0)
                {
                    album["year"] = json!(year);
                }
            }
            album["id"] = json!(logical);
            album["logicalAlbumId"] = album["id"].clone();
            album["sourceAlbumIds"] = json!(ids);
            album["albumArtist"] = json!(artist);
            album["artist"] = album["albumArtist"].clone();
            if let Some(found) = self
                .artists
                .iter()
                .find(|a| normalize(&text(a, "name")) == normalize(&artist))
            {
                album["artistId"] = found["id"].clone();
            } else if normalize(&text(sources[0], "artist")) != normalize(&artist) {
                album.as_object_mut().unwrap().remove("artistId");
            }
            album["songCount"] = json!(songs.len());
            album["duration"] = json!(songs
                .iter()
                .filter_map(|v| v["duration"].as_f64())
                .sum::<f64>());
            album.as_object_mut().unwrap().remove("starred");
            album["playCount"] = json!(sources
                .iter()
                .filter_map(|v| v["playCount"].as_u64())
                .sum::<u64>());
            if let Some(star) = sources
                .iter()
                .find_map(|v| v.get("starred").filter(|v| v.is_string()))
            {
                album["starred"] = star.clone();
            }
            album["song"] = json!(songs);
            albums.push(album);
        }
        self.source_to_logical = mappings;
        self.albums = albums;
        for artist in &mut self.artists {
            let id = text(artist, "id");
            let name = normalize(&text(artist, "name"));
            let count = self
                .albums
                .iter()
                .filter(|a| {
                    text(a, "artistId") == id
                        || normalize(&text(a, "artist")) == name
                        || array(a, "song").iter().any(|s| {
                            text(s, "artistId") == id
                                || array(s, "artists").iter().any(|v| text(v, "id") == id)
                        })
                })
                .count();
            artist["albumCount"] = json!(count);
        }

        let mut titles: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for a in &self.albums {
            titles
                .entry(normalize(&text(a, "name")))
                .or_default()
                .push(text(a, "id"));
        }
        self.ambiguous=titles.into_iter().filter(|(_,ids)|ids.len()>1).map(|(title,ids)|json!({"title":title,"logicalAlbumIds":ids,"reason":"Same title; release, year, credits or edition evidence does not support an automatic merge."})).collect();
    }
    pub fn album(&self, id: &str) -> Option<Value> {
        let logical = self
            .aliases
            .get(id)
            .and_then(|source| self.source_to_logical.get(source))
            .or_else(|| self.source_to_logical.get(id))
            .map(String::as_str)
            .unwrap_or(id);
        self.albums
            .iter()
            .find(|a| text(a, "id") == logical)
            .cloned()
    }
    pub fn song(&self, id: &str) -> Option<Value> {
        self.albums
            .iter()
            .flat_map(|a| array(a, "song"))
            .find(|s| text(s, "id") == id)
            .cloned()
    }
    pub fn artist(&self, id: &str) -> Option<Value> {
        let mut artist = self.artists.iter().find(|a| text(a, "id") == id)?.clone();
        let name = normalize(&text(&artist, "name"));
        let albums: Vec<_> = self
            .albums
            .iter()
            .filter(|a| {
                text(a, "artistId") == id
                    || normalize(&text(a, "artist")) == name
                    || array(a, "song").iter().any(|s| {
                        text(s, "artistId") == id
                            || array(s, "artists").iter().any(|v| text(v, "id") == id)
                    })
            })
            .cloned()
            .collect();
        artist["albumCount"] = json!(albums.len());
        artist["album"] = json!(albums);
        Some(artist)
    }
    pub fn sources(&self, id: &str) -> Vec<String> {
        self.album(id)
            .and_then(|a| a["sourceAlbumIds"].as_array().cloned())
            .unwrap_or_default()
            .iter()
            .filter_map(Value::as_str)
            .map(String::from)
            .collect()
    }
    pub fn override_action(&mut self, action: &str, ids: Vec<String>) -> Result<(), String> {
        if !["merge", "split", "undo"].contains(&action) {
            return Err("Unsupported album review operation.".into());
        }
        if action == "undo" {
            self.overrides = self.history.pop().ok_or("No album changes to undo.")?;
            self.reconcile();
            self.refreshed_at = super::cache::now().max(self.refreshed_at + 1);
            return Ok(());
        }
        let sources: BTreeSet<_> = ids.iter().flat_map(|id| self.sources(id)).collect();
        if sources.is_empty() || sources.len() > 500 {
            return Err("Select known albums from this library.".into());
        }
        self.history.push(self.overrides.clone());
        if self.history.len() > 20 {
            self.history.remove(0);
        }
        self.overrides
            .groups
            .retain(|_, values| !values.iter().any(|v| sources.contains(v)));
        match action {
            "merge" => {
                for id in &sources {
                    self.overrides.split.remove(id);
                }
                self.overrides.groups.insert(
                    uuid::Uuid::new_v4().to_string(),
                    sources.into_iter().collect(),
                );
            }
            "split" => {
                self.overrides.split.extend(sources);
            }
            _ => {
                self.history.pop();
                return Err("Unsupported album review operation.".into());
            }
        }
        self.reconcile();
        self.refreshed_at = super::cache::now().max(self.refreshed_at + 1);
        Ok(())
    }
    pub fn call(&self, endpoint: &str, params: &[(String, String)]) -> Option<Value> {
        let param = |key: &str| {
            params
                .iter()
                .find(|(k, _)| k == key)
                .map(|(_, v)| v.as_str())
                .unwrap_or("")
        };
        match endpoint {
            "getAlbum" => self.album(param("id")).map(|album| json!({"album":album})),
            "getSong" => self.song(param("id")).map(|song| json!({"song":song})),
            "getArtist" => self
                .artist(param("id"))
                .map(|artist| json!({"artist":artist})),
            "getArtists" => Some(json!({"artists":{"index":[{"artist":self.artists}]}})),
            "getAlbumList2" => {
                let mut albums = self.albums.clone();
                match param("type") {
                    "newest" if self.ranks.contains_key("newest") => {
                        let ranks = self.ranks["newest"]
                            .iter()
                            .enumerate()
                            .filter_map(|(index, id)| {
                                self.source_to_logical
                                    .get(id)
                                    .map(|logical| (logical.clone(), index))
                            })
                            .fold(BTreeMap::new(), |mut map, (id, index)| {
                                map.entry(id).or_insert(index);
                                map
                            });
                        albums.sort_by_key(|a| {
                            ranks.get(&text(a, "id")).copied().unwrap_or(usize::MAX)
                        });
                    }
                    "alphabeticalByArtist" => albums.sort_by_key(|a| {
                        (normalize(&text(a, "artist")), normalize(&text(a, "name")))
                    }),
                    "byYear" => {
                        albums.sort_by_key(|a| std::cmp::Reverse(a["year"].as_u64().unwrap_or(0)))
                    }
                    "frequent" => albums
                        .sort_by_key(|a| std::cmp::Reverse(a["playCount"].as_u64().unwrap_or(0))),
                    "newest" => albums.sort_by_key(|a| std::cmp::Reverse(text(a, "created"))),
                    _ => albums.sort_by_key(|a| normalize(&text(a, "name"))),
                }
                let offset = param("offset").parse::<usize>().unwrap_or(0);
                let size = param("size").parse::<usize>().unwrap_or(60).min(500);
                Some(
                    json!({"albumList2":{"album":albums.into_iter().skip(offset).take(size).collect::<Vec<_>>()}}),
                )
            }
            "search3" => {
                let q = normalize(param("query"));
                let matches = |v: &Value, k: &str| normalize(&text(v, k)).contains(&q);
                let mut songs: BTreeMap<String, Value> = BTreeMap::new();
                for album in &self.albums {
                    for s in array(album, "song") {
                        if q.is_empty()
                            || matches(s, "title")
                            || matches(s, "artist")
                            || matches(s, "album")
                        {
                            songs.entry(text(s, "id")).or_insert_with(|| s.clone());
                        }
                    }
                }
                let off = param("songOffset").parse::<usize>().unwrap_or(0);
                let count = param("songCount").parse::<usize>().unwrap_or(100).min(500);
                let artist_count = param("artistCount").parse::<usize>().unwrap_or(12).min(500);
                let album_count = param("albumCount").parse::<usize>().unwrap_or(24).min(500);
                Some(
                    json!({"searchResult3":{"song":songs.into_values().skip(off).take(count).collect::<Vec<_>>(),"album":self.albums.iter().filter(|a|matches(a,"name")||matches(a,"artist")).skip(param("albumOffset").parse::<usize>().unwrap_or(0)).take(album_count).collect::<Vec<_>>(),"artist":self.artists.iter().filter(|a|matches(a,"name")).skip(param("artistOffset").parse::<usize>().unwrap_or(0)).take(artist_count).collect::<Vec<_>>()}}),
                )
            }
            _ => None,
        }
    }
}
