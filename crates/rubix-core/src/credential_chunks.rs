use zeroize::Zeroizing;

/// keyring's Windows set_password encodes strings as UTF-16. Keep every blob
/// below Credential Manager's 2560-byte limit, including supplementary characters.
pub fn account_session_chunks(value: &str) -> Result<Vec<Zeroizing<String>>, &'static str> {
    if value.len() > 64_000 {
        return Err("Account session is too large.");
    }
    let mut chunks = Vec::new();
    let mut chunk = String::new();
    let mut encoded_bytes = 0;
    for character in value.chars() {
        let bytes = character.len_utf16() * 2;
        if encoded_bytes + bytes > 2000 {
            chunks.push(Zeroizing::new(std::mem::take(&mut chunk)));
            encoded_bytes = 0;
        }
        chunk.push(character);
        encoded_bytes += bytes;
    }
    chunks.push(Zeroizing::new(chunk));
    Ok(chunks)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_round_trip(value: &str) {
        let chunks = account_session_chunks(value).unwrap();
        assert!(chunks.len() <= 128);
        assert!(chunks.iter().all(|chunk| chunk.encode_utf16().count() * 2 <= 2000));
        let restored: String = chunks.iter().map(|chunk| chunk.as_str()).collect();
        assert_eq!(restored, value);
    }

    #[test]
    fn long_ascii_session_fits_real_windows_blob_encoding() {
        let session = "a".repeat(64_000);
        assert!(account_session_chunks(&session).unwrap().len() > 1);
        assert_round_trip(&session);
        assert!(account_session_chunks(&"a".repeat(64_001)).is_err());
    }

    #[test]
    fn unicode_profile_preserves_surrogate_pairs_and_all_characters() {
        assert_round_trip(&"Rubix 🟨 Å 日本語 🎵 ".repeat(1500));
        assert_round_trip("");
    }
}
