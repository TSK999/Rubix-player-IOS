use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
pub fn hash(value: &str) -> String {
    format!("{:x}", md5::compute(value))
}
pub fn read_json(path: &Path, limit: u64) -> Option<Value> {
    if fs::metadata(path).ok()?.len() > limit {
        return None;
    }
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}
pub fn atomic_json(path: &Path, value: &impl Serialize, limit: usize) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|_| "Cannot encode local library data.")?;
    if bytes.len() > limit {
        return Err("Local library data exceeds its storage limit.".into());
    }
    atomic_bytes(path, &bytes)
}
pub fn atomic_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("Invalid cache location.")?;
    fs::create_dir_all(parent).map_err(|_| "Cannot create local cache.")?;
    let mut file =
        tempfile::NamedTempFile::new_in(parent).map_err(|_| "Cannot create cache file.")?;
    file.write_all(bytes)
        .and_then(|_| file.as_file().sync_all())
        .map_err(|_| "Cannot save cache file.")?;
    file.persist(path)
        .map_err(|_| "Cannot replace cache file.")?;
    Ok(())
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub value: Value,
    pub fetched_at: u64,
    pub expires_at: u64,
    pub provider: String,
    pub source: String,
}
pub struct DiskCache {
    pub root: PathBuf,
    lock: Mutex<()>,
    budget: u64,
}
impl DiskCache {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            lock: Mutex::new(()),
            budget: 512 * 1024 * 1024,
        }
    }
    #[cfg(test)]
    pub(crate) fn limited(root: PathBuf, budget: u64) -> Self {
        Self {
            root,
            lock: Mutex::new(()),
            budget,
        }
    }
    fn path(&self, kind: &str, key: &str) -> Result<PathBuf, String> {
        if !["metadata", "lyrics", "artwork"].contains(&kind) {
            return Err("Invalid cache category.".into());
        }
        let name = if kind == "artwork" {
            format!("{}.jpg", hash(key))
        } else {
            hash(key)
        };
        Ok(self.root.join(kind).join(name))
    }
    pub fn get(&self, kind: &str, key: &str) -> Option<Entry> {
        let _guard = self.lock.lock().ok()?;
        let path = self.path(kind, key).ok()?;
        serde_json::from_value(read_json(&path, 4 * 1024 * 1024)?).ok()
    }
    pub fn put(&self, kind: &str, key: &str, entry: &Entry) -> Result<(), String> {
        let _guard = self.lock.lock().map_err(|_| "Cache is unavailable.")?;
        let path = self.path(kind, key)?;
        atomic_json(&path, entry, 4 * 1024 * 1024)?;
        self.prune(&path)
    }
    pub fn image(&self, key: &str) -> Option<PathBuf> {
        let path = self.path("artwork", key).ok()?;
        path.is_file().then_some(path)
    }
    pub fn put_image(&self, key: &str, bytes: &[u8]) -> Result<PathBuf, String> {
        if bytes.len() > 8 * 1024 * 1024 {
            return Err("Artwork exceeds the cache limit.".into());
        }
        let _guard = self.lock.lock().map_err(|_| "Cache is unavailable.")?;
        let path = self.path("artwork", key)?;
        atomic_bytes(&path, bytes)?;
        self.prune(&path)?;
        Ok(path)
    }
    fn files(&self) -> Vec<(PathBuf, u64, u64)> {
        let mut files = vec![];
        for kind in ["metadata", "lyrics", "artwork"] {
            if let Ok(items) = fs::read_dir(self.root.join(kind)) {
                for item in items.flatten() {
                    if let Ok(meta) = item.metadata() {
                        if meta.is_file() {
                            files.push((
                                item.path(),
                                meta.len(),
                                meta.modified()
                                    .ok()
                                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                                    .map(|v| v.as_secs())
                                    .unwrap_or(0),
                            ));
                        }
                    }
                }
            }
        }
        files
    }
    fn prune(&self, protect: &Path) -> Result<(), String> {
        let mut files = self.files();
        files.sort_by_key(|x| x.2);
        let mut size: u64 = files.iter().map(|x| x.1).sum();
        let mut count = files.len();
        for (path, bytes, _) in files {
            if size <= self.budget && count <= 5000 {
                break;
            }
            if path != protect {
                fs::remove_file(path).map_err(|_| "Cannot evict old cache files.")?;
                size = size.saturating_sub(bytes);
                count -= 1;
            }
        }
        Ok(())
    }
    pub fn stats(&self) -> Value {
        let files = self.files();
        serde_json::json!({"bytes":files.iter().map(|x|x.1).sum::<u64>(),"files":files.len(),"limit":self.budget})
    }
    pub fn clear(&self, kind: &str) -> Result<(), String> {
        let _guard = self.lock.lock().map_err(|_| "Cache is unavailable.")?;
        self.path(kind, "")?;
        let dir = self.root.join(kind);
        if dir.exists() {
            fs::remove_dir_all(dir).map_err(|_| "Cannot clear this cache.")?;
        }
        Ok(())
    }
}
