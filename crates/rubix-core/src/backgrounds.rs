use image::{AnimationDecoder, GenericImageView, ImageDecoder, ImageFormat, ImageReader};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Cursor, Write},
    path::{Path, PathBuf},
};
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundAsset {
    pub id: String,
    pub path: PathBuf,
    pub poster_path: PathBuf,
    pub animated: bool,
    pub width: u32,
    pub height: u32,
    pub frames: usize,
}
fn root_checked(root: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(root).map_err(|_| "Cannot create background storage.")?;
    root.canonicalize()
        .map_err(|_| "Cannot locate background storage.".into())
}
fn bounded_path(root: &Path, name: &str) -> Result<PathBuf, String> {
    let root = root_checked(root)?;
    let path = root.join(name);
    if path.exists() {
        let canonical = path
            .canonicalize()
            .map_err(|_| "Cannot read this background.")?;
        if !canonical.starts_with(&root) {
            return Err("Background is outside application storage.".into());
        }
    }
    Ok(path)
}
fn write_new(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut pending =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid background directory.")?)
            .map_err(|_| "Cannot create background file.")?;
    pending
        .write_all(bytes)
        .map_err(|_| "Cannot write background file.")?;
    pending
        .persist_noclobber(path)
        .map_err(|_| "Cannot save background file.")?;
    Ok(())
}
pub fn import(root: &Path, source: &Path) -> Result<BackgroundAsset, String> {
    let metadata = fs::metadata(source).map_err(|_| "Cannot read the selected image.")?;
    if metadata.len() > 20 * 1024 * 1024 {
        return Err("Choose an image smaller than 20 MB.".into());
    }
    let bytes = fs::read(source).map_err(|_| "Cannot read the selected image.")?;
    let format = image::guess_format(&bytes).map_err(|_| "Unrecognized image format.")?;
    let extension = match format {
        ImageFormat::Png => "png",
        ImageFormat::Jpeg => "jpg",
        ImageFormat::Gif => "gif",
        _ => return Err("Choose PNG, JPEG, or GIF artwork.".into()),
    };
    let mut reader = ImageReader::with_format(Cursor::new(&bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().map_err(|_| {
        "The image is corrupt or exceeds 4096 pixels / the memory limit.".to_string()
    })?;
    let (width, height) = image.dimensions();
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 16_777_216 {
        return Err("Image dimensions are too large.".into());
    }
    let mut frames = 1;
    if format == ImageFormat::Gif {
        let mut decoder = image::codecs::gif::GifDecoder::new(Cursor::new(&bytes))
            .map_err(|_| "Cannot decode the GIF.")?;
        let mut bounds = image::Limits::default();
        bounds.max_image_width = Some(4096);
        bounds.max_image_height = Some(4096);
        bounds.max_alloc = Some(128 * 1024 * 1024);
        decoder
            .set_limits(bounds)
            .map_err(|_| "GIF dimensions exceed the image limit.")?;
        frames = 0;
        for frame in decoder.into_frames() {
            frame.map_err(|_| "The GIF contains a corrupt frame.")?;
            frames += 1;
            if frames > 400 || frames as u64 * u64::from(width) * u64::from(height) > 160_000_000 {
                return Err("GIF exceeds 400 frames or the decoded animation limit. Choose a smaller animation.".into());
            }
        }
    }
    let id = format!("{}.{}", uuid::Uuid::new_v4().simple(), extension);
    let path = bounded_path(root, &id)?;
    let poster_path = bounded_path(root, &format!("{id}.poster.png"))?;
    let mut poster = Cursor::new(Vec::new());
    image
        .thumbnail(1920, 1080)
        .write_to(&mut poster, ImageFormat::Png)
        .map_err(|_| "Cannot create the background preview.")?;
    write_new(&poster_path, &poster.into_inner())?;
    if let Err(error) = write_new(&path, &bytes) {
        let _ = fs::remove_file(&poster_path);
        return Err(error);
    }
    let asset = BackgroundAsset {
        id: id.clone(),
        path,
        poster_path,
        animated: frames > 1,
        width,
        height,
        frames,
    };
    let record = bounded_path(root, &format!("{id}.json"))?;
    let data = serde_json::to_vec(&asset).map_err(|_| "Cannot encode background information.")?;
    if let Err(error) = write_new(&record, &data) {
        let _ = fs::remove_file(&asset.path);
        let _ = fs::remove_file(&asset.poster_path);
        return Err(error);
    }
    Ok(asset)
}
pub fn get(root: &Path, id: &str) -> Result<BackgroundAsset, String> {
    if !crate::experience::asset_id_valid(id) {
        return Err("Invalid background identifier.".into());
    }
    let path = bounded_path(root, id)?;
    if !path.is_file() {
        return Err("Imported background is missing. Choose the image again.".into());
    }
    let record = bounded_path(root, &format!("{id}.json"))?;
    let mut asset: BackgroundAsset = serde_json::from_slice(
        &fs::read(record).map_err(|_| "Background information is missing.")?,
    )
    .map_err(|_| "Background information is corrupt.")?;
    asset.id = id.into();
    asset.path = path;
    asset.poster_path = bounded_path(root, &format!("{id}.poster.png"))?;
    Ok(asset)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imports_real_images_preserves_original_and_rejects_traversal() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("cover.png");
        let original = include_bytes!("../../../src-tauri/icons/64x64.png");
        fs::write(&source, original).unwrap();
        let asset = import(&root.path().join("managed"), &source).unwrap();
        assert_eq!(fs::read(&asset.path).unwrap(), original);
        assert_eq!(fs::read(source).unwrap(), original);
        assert!(asset.poster_path.exists());
        assert_eq!(
            get(&root.path().join("managed"), &asset.id).unwrap().width,
            64
        );
        assert!(get(root.path(), "../../cover.png").is_err());
    }
    #[test]
    fn invalid_or_disguised_files_do_not_get_imported() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("wrong.gif");
        fs::write(&file, b"not an image").unwrap();
        assert!(import(&root.path().join("managed"), &file).is_err());
    }
}
#[cfg(test)]
mod animated_tests {
    use super::*;
    #[test]
    fn gif_animation_and_jpeg_bytes_are_preserved() {
        let root = tempfile::tempdir().unwrap();
        for (name, bytes) in [
            (
                "animated.gif",
                include_bytes!("../../../tests/fixtures/animated.gif").as_slice(),
            ),
            (
                "image.jpg",
                include_bytes!("../../../tests/fixtures/image.jpg").as_slice(),
            ),
        ] {
            let file = root.path().join(name);
            fs::write(&file, bytes).unwrap();
            let asset = import(&root.path().join("managed"), &file).unwrap();
            assert_eq!(fs::read(asset.path).unwrap(), bytes);
            if name.ends_with("gif") {
                assert!(asset.animated);
                assert_eq!(asset.frames, 2);
            } else {
                assert!(!asset.animated);
            }
            assert!(asset.poster_path.exists());
        }
    }
}
