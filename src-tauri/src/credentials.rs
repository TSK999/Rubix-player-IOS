use rubix_core::config::ServerConfig;

fn entry(server: &ServerConfig) -> Result<keyring::Entry, String> {
    keyring::Entry::new(
        "com.rubix.player",
        &format!("{}@{}", server.username, server.url),
    )
    .map_err(|_| "Secure credential storage is unavailable.".to_string())
}

pub fn save(server: &ServerConfig, password: &str) -> Result<(), String> {
    entry(server)?.set_password(password).map_err(|_| {
        "Cannot save credentials in the operating system credential store.".to_string()
    })
}

pub fn load(server: &ServerConfig) -> Result<String, String> {
    entry(server)?.get_password().map_err(|_| {
        "Saved credentials are unavailable. Enter your password to reconnect.".to_string()
    })
}

pub fn delete(server: &ServerConfig) -> Result<(), String> {
    match entry(server)?.delete_credential() {
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(
            "Cannot remove the saved credential from the operating system credential store.".into(),
        ),
    }
}

// Public metadata keys use separate OS credential entries, never the music password.
fn provider_entry(provider: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("com.rubix.player.metadata", provider)
        .map_err(|_| "Secure provider key storage is unavailable.".into())
}
pub fn provider_load(provider: &str) -> Option<String> {
    provider_entry(provider).ok()?.get_password().ok()
}
pub fn provider_save(provider: &str, value: &str) -> Result<(), String> {
    let entry = provider_entry(provider)?;
    if value.is_empty() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("Cannot remove this provider key.".into()),
        }
    } else {
        entry
            .set_password(value)
            .map_err(|_| "Cannot save this provider key in the OS credential store.".into())
    }
}

// Supabase sessions use a separate service. Chunks respect Windows Credential Manager's
// 2560-byte blob limit; publish the manifest only after every chunk has been saved.
fn account_entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("com.rubix.player.accounts", key)
        .map_err(|_| "Secure account storage is unavailable.".into())
}
fn read_manifest(key: &str) -> Result<Option<(String, usize)>, String> {
    match account_entry(key)?.get_password() {
        Ok(value) => {
            let (id, count) = value.split_once(':').ok_or("Invalid account credential manifest.")?;
            let count: usize = count.parse().map_err(|_| "Invalid account credential manifest.")?;
            if uuid::Uuid::parse_str(id).is_err() || count == 0 || count > 64 { return Err("Invalid account credential manifest.".into()); }
            Ok(Some((id.to_string(), count)))
        },
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Cannot read the OS account credential store.".into()),
    }
}
fn delete_chunks(key: &str, manifest: Option<(String, usize)>) {
    if let Some((id,count)) = manifest {
        for index in 0..count {
            if let Ok(entry) = account_entry(&format!("{key}:{id}:{index}")) { let _ = entry.delete_credential(); }
        }
    }
}
#[tauri::command]
pub fn account_storage(operation: String, key: String, value: Option<String>) -> Result<Option<String>, String> {
    if !["rubix-player-auth-v1", "rubix-player-auth-v1-code-verifier"].contains(&key.as_str()) { return Err("Invalid account storage key.".into()); }
    let previous = read_manifest(&key)?;
    match operation.as_str() {
        "get" => {
            let Some((id,count)) = previous else { return Ok(None); };
            let mut data = String::new();
            for index in 0..count { data.push_str(&account_entry(&format!("{key}:{id}:{index}"))?.get_password().map_err(|_| "Cannot read saved account session.")?); }
            Ok(Some(data))
        },
        "set" => {
            let data = zeroize::Zeroizing::new(value.ok_or("Account session missing.")?);
            if data.len() > 64000 { return Err("Account session is too large.".into()); }
            let mut chunks = Vec::new(); let mut chunk = String::new();
            for c in data.chars() {
                if chunk.len() + c.len_utf8() > 1800 { chunks.push(chunk); chunk = String::new(); }
                chunk.push(c);
            }
            chunks.push(chunk);
            let id = uuid::Uuid::new_v4().to_string();
            for (index,chunk) in chunks.iter().enumerate() {
                if account_entry(&format!("{key}:{id}:{index}"))?.set_password(chunk).is_err() {
                    delete_chunks(&key, Some((id, chunks.len()))); return Err("Cannot save account credentials in the OS store.".into());
                }
            }
            if account_entry(&key)?.set_password(&format!("{}:{}",id,chunks.len())).is_err() {
                delete_chunks(&key, Some((id,chunks.len()))); return Err("Cannot save the account session manifest.".into());
            }
            delete_chunks(&key, previous); Ok(None)
        },
        "remove" => {
            match account_entry(&key)?.delete_credential() {
                Ok(_) | Err(keyring::Error::NoEntry) => {},
                Err(_) => return Err("Cannot remove the saved account session.".into()),
            }
            delete_chunks(&key, previous); Ok(None)
        },
        _ => Err("Invalid account storage operation.".into()),
    }
}
