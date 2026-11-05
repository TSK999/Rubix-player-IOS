use base64::Engine;
use serde::{Deserialize, Serialize};
use std::{io::Write, path::Path};
use zip::write::SimpleFileOptions;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataFields {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub genre: String,
    pub year: String,
    pub track_number: String,
    pub disc_number: String,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Artwork {
    pub mime_type: String,
    pub base64: String,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataExport {
    pub track_id: String,
    pub server_path: Option<String>,
    pub original: MetadataFields,
    pub draft: MetadataFields,
    pub artwork: Option<Artwork>,
}
fn values(fields: &MetadataFields) -> [&str; 8] {
    [
        &fields.title,
        &fields.artist,
        &fields.album,
        &fields.album_artist,
        &fields.genre,
        &fields.year,
        &fields.track_number,
        &fields.disc_number,
    ]
}
pub fn export(path: &Path, payload: MetadataExport) -> Result<(), String> {
    if !path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("zip"))
    {
        return Err("Choose a .zip file for the metadata draft.".into());
    }
    if payload.track_id.len() > 1024
        || payload.server_path.as_ref().is_some_and(|p| p.len() > 4096)
        || values(&payload.original)
            .iter()
            .chain(values(&payload.draft).iter())
            .any(|v| v.len() > 4096)
    {
        return Err("Metadata fields are too large.".into());
    }
    let cover = if let Some(art) = &payload.artwork {
        if art.mime_type != "image/png" || art.base64.len() > 12 * 1024 * 1024 {
            return Err("Artwork must be a PNG smaller than 8 MB.".into());
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(&art.base64)
            .map_err(|_| "Invalid artwork data.".to_string())?;
        if bytes.len() > 8 * 1024 * 1024 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("Invalid PNG artwork.".into());
        }
        Some(bytes)
    } else {
        None
    };
    let file_name = payload
        .server_path
        .as_deref()
        .unwrap_or("")
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("");
    let clean = |v: &str| v.replace(['\t', '\r', '\n'], " ");
    let mut columns = vec![clean(file_name)];
    columns.extend(values(&payload.draft).into_iter().map(clean));
    let tsv = columns.join("\t") + "\r\n";
    let format="%_filename_ext%\t%title%\t%artist%\t%album%\t%albumartist%\t%genre%\t%year%\t%track%\t%discnumber%";
    // The user chooses only the export destination. server_path is descriptive data,
    // never a path opened by this service. No audio-file write API exists.
    let manifest = serde_json::json!({"schema":"rubix.metadata-draft.v1","audioFilesModified":false,"trackId":payload.track_id,"serverPath":payload.server_path,"original":payload.original,"draft":payload.draft,"artworkFile":cover.as_ref().map(|_|"cover.png")});
    let json = serde_json::to_vec_pretty(&manifest)
        .map_err(|_| "Cannot encode metadata draft.".to_string())?;
    let parent = path.parent().ok_or("Choose an export directory.")?;
    let mut pending = tempfile::NamedTempFile::new_in(parent)
        .map_err(|_| "Cannot create the metadata export.".to_string())?;
    {
        let mut archive = zip::ZipWriter::new(pending.as_file_mut());
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut entry = |name: &str, data: &[u8]| -> Result<(), String> {
            archive
                .start_file(name, options)
                .map_err(|_| "Cannot create the export archive.".to_string())?;
            archive
                .write_all(data)
                .map_err(|_| "Cannot write the export archive.".to_string())
        };
        entry("metadata.json", &json)?;
        entry("tags.tsv", tsv.as_bytes())?;
        entry("mp3tag-format.txt", format.as_bytes())?;
        entry("README.txt",b"Rubix metadata draft\r\n\r\nNo original audio files were changed. This archive contains proposed tags and optional PNG cover artwork.\r\n\r\nExternal editing with Mp3tag:\r\n1. Open a writable copy of the correct original audio file in Mp3tag. Do not use a read-only Navidrome mount.\r\n2. Select only that file. Choose Convert > Text File - Tag, select tags.tsv, and use the tab-separated format in mp3tag-format.txt. The first field matches the original filename. If serverPath was unavailable, replace the first placeholder with %dummy% and select the correct file manually.\r\n3. Preview the import. If present, add cover.png with Mp3tag's cover-art control. Save the tags in Mp3tag. Make a backup of the audio file first.\r\n4. After applying changes to a library file through an authorized writable location, run a library rescan in Navidrome. Rubix does not rescan after export because exporting has not changed a music file.\r\n\r\nmetadata.json preserves exact text. Tabs and newlines are normalized to spaces in tags.tsv for text-file import.\r\nhttps://docs.mp3tag.de/converters/import-tags-from-text-files/\r\n")?;
        if let Some(bytes) = cover {
            entry("cover.png", &bytes)?;
        }
        drop(entry);
        archive
            .finish()
            .map_err(|_| "Cannot finish the metadata export.".to_string())?;
    }
    pending
        .as_file()
        .sync_all()
        .map_err(|_| "Cannot flush the metadata export.".to_string())?;
    pending
        .persist(path)
        .map_err(|_| "Cannot save the metadata export.".to_string())?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    fn fields() -> MetadataFields {
        MetadataFields {
            title: "New title".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            album_artist: "".into(),
            genre: "Jazz".into(),
            year: "2026".into(),
            track_number: "1".into(),
            disc_number: "1".into(),
        }
    }
    #[test]
    fn export_writes_a_draft_and_never_opens_or_modifies_the_source_path() {
        let cover = include_bytes!("../../../src-tauri/icons/64x64.png");
        let root = tempfile::tempdir().unwrap();
        let original = root.path().join("song.flac");
        std::fs::write(&original, b"original audio bytes").unwrap();
        let out = root.path().join("draft.zip");
        export(
            &out,
            MetadataExport {
                track_id: "1".into(),
                server_path: Some(original.to_string_lossy().to_string()),
                original: fields(),
                draft: fields(),
                artwork: Some(Artwork {
                    mime_type: "image/png".into(),
                    base64: base64::engine::general_purpose::STANDARD.encode(cover),
                }),
            },
        )
        .unwrap();
        assert_eq!(std::fs::read(&original).unwrap(), b"original audio bytes");
        let mut zip = zip::ZipArchive::new(std::fs::File::open(out).unwrap()).unwrap();
        let mut json = String::new();
        zip.by_name("metadata.json")
            .unwrap()
            .read_to_string(&mut json)
            .unwrap();
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(value["audioFilesModified"], false);
        assert_eq!(value["draft"]["title"], "New title");
        assert_eq!(zip.len(), 5);
        let mut exported_cover = Vec::new();
        zip.by_name("cover.png")
            .unwrap()
            .read_to_end(&mut exported_cover)
            .unwrap();
        assert_eq!(exported_cover, cover);
        assert!(export(
            &original,
            MetadataExport {
                track_id: "1".into(),
                server_path: None,
                original: fields(),
                draft: fields(),
                artwork: None,
            }
        )
        .is_err());
        assert_eq!(std::fs::read(&original).unwrap(), b"original audio bytes");
    }
    #[test]
    fn invalid_artwork_does_not_create_an_export() {
        let root = tempfile::tempdir().unwrap();
        let out = root.path().join("draft.zip");
        assert!(export(
            &out,
            MetadataExport {
                track_id: "1".into(),
                server_path: Some("../../music/track.mp3".into()),
                original: fields(),
                draft: fields(),
                artwork: Some(Artwork {
                    mime_type: "image/png".into(),
                    base64: "invalid".into()
                })
            }
        )
        .is_err());
        assert!(!out.exists());
    }
}
