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
