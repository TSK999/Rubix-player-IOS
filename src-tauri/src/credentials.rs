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
