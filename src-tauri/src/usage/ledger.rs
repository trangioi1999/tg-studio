//! Usage ledger, price history, app settings and file export for the Usage screen.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, State};

use crate::store::{PriceRow, Store, UsageRow};
use crate::AppError;

/// Settings the UI may read and write. Anything else is refused.
const SETTING_KEYS: [&str; 3] = ["budgets", "bridge", "agents"];

#[tauri::command(async)]
pub fn usage_report(store: State<'_, Store>, since: u64) -> Result<Vec<UsageRow>, AppError> {
    store.usage_rows(since).map_err(|e| app_err!("usage.reportUnreadable", "Không đọc được dữ liệu usage: {detail}", detail = e))
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeNote {
    pub topic: String,
    pub agent: String,
    pub at: u64,
    pub text: String,
}

/// tg-bridge notes of the task this run belongs to.
#[tauri::command(async)]
pub fn bridge_notes(store: State<'_, Store>, run_id: String) -> Result<Vec<BridgeNote>, AppError> {
    let scope = store.run_scope(&run_id).map_err(|_| app_err!("usage.runNotFound", "Không tìm thấy lượt chạy."))?;
    let notes = store.notes(&scope, None).map_err(|e| app_err!("usage.notesUnreadable", "Không đọc được ghi chú: {detail}", detail = e))?;
    Ok(notes.into_iter().map(|(topic, agent, at, text)| BridgeNote { topic, agent, at, text }).collect())
}

#[tauri::command(async)]
pub fn list_prices(store: State<'_, Store>) -> Result<Vec<PriceRow>, AppError> {
    store.prices().map_err(|e| app_err!("usage.pricesUnreadable", "Không đọc được bảng giá: {detail}", detail = e))
}

#[tauri::command(async)]
pub fn add_price(store: State<'_, Store>, price: PriceRow) -> Result<(), AppError> {
    store.add_price(&price).map_err(|_| app_err!("usage.invalidPrice", "Giá phải là số không âm."))
}

#[tauri::command(async)]
pub fn get_setting(store: State<'_, Store>, key: String) -> Result<Option<String>, AppError> {
    known_setting(&key)?;
    store.setting(&key).map_err(|e| app_err!("usage.settingUnreadable", "Không đọc được cài đặt: {detail}", detail = e))
}

#[tauri::command(async)]
pub fn set_setting(store: State<'_, Store>, key: String, value: String) -> Result<(), AppError> {
    known_setting(&key)?;
    serde_json::from_str::<serde_json::Value>(&value).map_err(|_| app_err!("usage.settingNotJson", "Cài đặt phải là JSON hợp lệ."))?;
    store.set_setting(&key, &value).map_err(|e| app_err!("usage.settingNotSaved", "Không lưu được cài đặt: {detail}", detail = e))
}

fn known_setting(key: &str) -> Result<(), AppError> {
    if SETTING_KEYS.contains(&key) { Ok(()) } else { Err(app_err!("usage.unknownSetting", "Không có cài đặt {key}.", key = key)) }
}

/// Writes an export into the Downloads folder (home if there is none) and returns its path.
#[tauri::command(async)]
pub fn save_export(app: AppHandle, name: String, content: String) -> Result<String, AppError> {
    let dir = app.path().download_dir().or_else(|_| app.path().home_dir()).map_err(|e| app_err!("usage.noExportDir", "Không tìm thấy thư mục để lưu: {detail}", detail = e))?;
    let path = free_path(&dir, &name)?;
    std::fs::write(&path, content).map_err(|e| app_err!("usage.exportNotSaved", "Không lưu được {path}: {detail}", path = path.display(), detail = e))?;
    Ok(path.to_string_lossy().into_owned())
}

/// A safe file name in `dir` that does not overwrite anything: `name`, `name (2)`, ...
fn free_path(dir: &Path, name: &str) -> Result<PathBuf, AppError> {
    let clean: String = name.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '-' }).collect();
    let clean = clean.trim_matches(|c| c == '.' || c == '-');
    if clean.is_empty() { return Err(app_err!("usage.invalidFileName", "Tên tệp không hợp lệ.")); }
    let (stem, ext) = match clean.rsplit_once('.') { Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")), _ => (clean.to_string(), String::new()) };
    (1..1000).map(|i| dir.join(if i == 1 { format!("{stem}{ext}") } else { format!("{stem} ({i}){ext}") }))
        .find(|p| !p.exists()).ok_or_else(|| app_err!("usage.noFreeFileName", "Không tìm được tên tệp trống."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_settings_are_read_or_written() {
        assert!(known_setting("budgets").is_ok());
        let error = known_setting("secret").unwrap_err();
        assert_eq!(error.code, "usage.unknownSetting");
        assert_eq!(error.message, "Không có cài đặt secret.");
    }

    #[test]
    fn export_names_are_sanitized_and_never_overwrite() {
        let dir = std::env::temp_dir().join(format!("tg-export-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = free_path(&dir, "../usage 2026/11.csv").unwrap();
        assert_eq!(first.parent().unwrap(), dir);
        assert_eq!(first.file_name().unwrap(), "usage-2026-11.csv");
        std::fs::write(&first, "x").unwrap();
        assert_eq!(free_path(&dir, "usage-2026-11.csv").unwrap().file_name().unwrap(), "usage-2026-11 (2).csv");
        assert_eq!(free_path(&dir, "../..").unwrap_err().code, "usage.invalidFileName");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
