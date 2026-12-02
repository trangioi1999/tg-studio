//! Background images the user picks for the app (Cài đặt › Giao diện › Ảnh nền).
//!
//! Each picked file is copied into `<app data>/backgrounds/<uuid>.<ext>`, so the page
//! never loads anything from the network or from an arbitrary path: the UI reads the
//! bytes back by id and shows them as a `blob:` URL (allowed by `img-src` in the CSP).
//! Animated GIF and WebP keep working that way; video would need `media-src`, which the
//! CSP does not open.
use base64::Engine;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use crate::AppError;

/// A few seconds of a large animated GIF still fit; past this the app would stutter.
const MAX_SIZE: usize = 20 * 1024 * 1024;

static DIR: OnceLock<PathBuf> = OnceLock::new();

/// Where backgrounds live (`<app data>/backgrounds`). Set once at startup.
pub fn init(dir: PathBuf) { let _ = DIR.set(dir); }

fn dir() -> Result<&'static PathBuf, AppError> { DIR.get().ok_or_else(|| app_err!("system.backgroundsNoDir", "Chưa có thư mục lưu ảnh nền.")) }

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundFile {
    /// The file name inside the folder, which is also how the UI asks for it.
    pub id: String,
    pub size: u64,
    pub animated: bool,
}

/// The image type from the bytes themselves, not the name: only real images are kept.
fn kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { return Some("png"); }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) { return Some("jpg"); }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") { return Some("gif"); }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" { return Some("webp"); }
    None
}

/// Whether the image has more than one frame, so the UI knows to pause it.
fn animated(ext: &str, bytes: &[u8]) -> bool {
    match ext {
        // More than one image descriptor after the header.
        "gif" => bytes.windows(2).filter(|w| w == &[0x00, 0x2C]).count() > 1,
        // An ANIM chunk in the extended WebP container.
        "webp" => bytes.windows(4).any(|w| w == b"ANIM"),
        // An acTL chunk before the image data makes it APNG.
        "png" => bytes.windows(4).any(|w| w == b"acTL"),
        _ => false,
    }
}

/// Only names the app wrote itself: a uuid and a known extension, nothing else.
fn file_in(root: &Path, id: &str) -> Result<PathBuf, AppError> {
    let missing = || app_err!("system.backgroundMissing", "Không tìm thấy ảnh nền.");
    let (stem, ext) = id.split_once('.').ok_or_else(missing)?;
    let ok = stem.len() == 32 && stem.chars().all(|c| c.is_ascii_hexdigit()) && ["png", "jpg", "gif", "webp"].contains(&ext);
    if !ok { return Err(missing()); }
    let path = root.join(id);
    if path.is_file() { Ok(path) } else { Err(missing()) }
}

fn describe(path: &Path) -> Option<BackgroundFile> {
    let id = path.file_name()?.to_str()?.to_string();
    let bytes = std::fs::read(path).ok()?;
    let ext = kind(&bytes)?;
    Some(BackgroundFile { id, size: bytes.len() as u64, animated: animated(ext, &bytes) })
}

fn save_in(root: &Path, data: &str) -> Result<BackgroundFile, AppError> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|_| app_err!("system.backgroundCorrupt", "Tệp ảnh hỏng."))?;
    if bytes.len() > MAX_SIZE { return Err(app_err!("system.backgroundTooLarge", "Ảnh quá lớn (tối đa 20 MB).")); }
    let ext = kind(&bytes).ok_or_else(|| app_err!("system.backgroundNotImage", "Chỉ nhận ảnh PNG, JPEG, GIF hoặc WebP."))?;
    let not_saved = |e: std::io::Error| app_err!("system.backgroundNotSaved", "Không lưu được ảnh nền: {detail}", detail = e);
    std::fs::create_dir_all(root).map_err(not_saved)?;
    let id = format!("{}.{ext}", uuid::Uuid::new_v4().simple());
    std::fs::write(root.join(&id), &bytes).map_err(not_saved)?;
    Ok(BackgroundFile { id, size: bytes.len() as u64, animated: animated(ext, &bytes) })
}

fn list_in(root: &Path) -> Vec<BackgroundFile> {
    let Ok(entries) = std::fs::read_dir(root) else { return vec![] };
    let mut files: Vec<(std::time::SystemTime, BackgroundFile)> = entries.flatten()
        .filter(|e| e.file_name().to_str().is_some_and(|n| file_in(root, n).is_ok()))
        .filter_map(|e| Some((e.metadata().and_then(|m| m.modified()).ok()?, describe(&e.path())?)))
        .collect();
    files.sort_by_key(|(at, _)| *at);
    files.into_iter().map(|(_, f)| f).collect()
}

/// Saves a picked image (base64) and returns how to ask for it again.
#[tauri::command]
pub fn save_background(data: String) -> Result<BackgroundFile, AppError> { save_in(dir()?, &data) }

/// The saved images, oldest first, so new ones land at the end of the grid.
#[tauri::command]
pub fn list_backgrounds() -> Result<Vec<BackgroundFile>, AppError> { Ok(list_in(dir()?)) }

/// The raw bytes of one saved image; the UI wraps them in a `blob:` URL.
#[tauri::command]
pub fn read_background(id: String) -> Result<tauri::ipc::Response, AppError> {
    let path = file_in(dir()?, &id)?;
    let bytes = std::fs::read(path).map_err(|e| app_err!("system.backgroundUnreadable", "Không đọc được ảnh nền: {detail}", detail = e))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn delete_background(id: String) -> Result<(), AppError> {
    let path = file_in(dir()?, &id)?;
    std::fs::remove_file(path).map_err(|e| app_err!("system.backgroundNotDeleted", "Không xoá được ảnh nền: {detail}", detail = e))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tg-bg-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn b64(bytes: &[u8]) -> String { base64::engine::general_purpose::STANDARD.encode(bytes) }

    #[test]
    fn only_real_images_are_saved_and_listed() {
        let root = root();
        let png = save_in(&root, &b64(b"\x89PNG\r\n\x1a\n fake")).unwrap();
        assert!(png.id.ends_with(".png") && !png.animated, "{png:?}");
        let gif = save_in(&root, &b64(b"GIF89a....\x00\x2C frame1 \x00\x2C frame2")).unwrap();
        assert!(gif.id.ends_with(".gif") && gif.animated);
        let webp = save_in(&root, &b64(b"RIFF\x10\0\0\0WEBPVP8X....ANIM")).unwrap();
        assert!(webp.id.ends_with(".webp") && webp.animated);

        assert_eq!(save_in(&root, &b64(b"<svg onload=alert(1)>")).unwrap_err().code, "system.backgroundNotImage");
        assert_eq!(save_in(&root, "%%%").unwrap_err().code, "system.backgroundCorrupt");

        std::fs::write(root.join("notes.txt"), "x").unwrap();
        let listed: Vec<String> = list_in(&root).into_iter().map(|f| f.id).collect();
        assert_eq!(listed.len(), 3, "{listed:?}");
        assert!(listed.contains(&png.id) && listed.contains(&gif.id));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ids_never_reach_outside_the_folder() {
        let root = root();
        let saved = save_in(&root, &b64(b"\xFF\xD8\xFF jpeg")).unwrap();
        assert!(file_in(&root, &saved.id).is_ok());
        for id in ["../secret.png", "/etc/passwd", "notes.txt", "0123456789abcdef0123456789abcdef.svg", "0123456789abcdef0123456789abcdef.png"] {
            assert_eq!(file_in(&root, id).unwrap_err().code, "system.backgroundMissing", "{id}");
        }
        std::fs::remove_dir_all(root).unwrap();
    }
}
