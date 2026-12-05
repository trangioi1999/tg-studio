//! How long an idle agent session stays open before the core closes it
//! (Running sessions drawer). Stored in `settings` under `idle_limit_minutes`; 0 means never.

use std::time::Duration;

use crate::error::AppError;
use crate::store::Store;

const KEY: &str = "idle_limit_minutes";
/// Matches Claude's 1-hour prompt cache TTL so idle sessions are not closed while the cache is still warm.
pub(crate) const DEFAULT_MINUTES: u32 = 60;
/// The choices the UI offers; anything else is refused. 0 = never close.
pub(crate) const CHOICES: [u32; 5] = [5, 15, 30, 60, 0];
/// "Never" still needs a finite sleep: a year is longer than any app session.
const NEVER: Duration = Duration::from_secs(365 * 24 * 60 * 60);

fn parse(raw: Option<String>) -> u32 {
    raw.and_then(|v| v.trim().parse().ok()).filter(|m| CHOICES.contains(m)).unwrap_or(DEFAULT_MINUTES)
}

pub(crate) fn limit_of(minutes: u32) -> Duration {
    if minutes == 0 { NEVER } else { Duration::from_secs(u64::from(minutes) * 60) }
}

/// The limit for a session that goes idle now; a read error keeps the default.
pub(crate) fn idle_limit(store: &Store) -> Duration {
    limit_of(parse(store.setting(KEY).ok().flatten()))
}

#[tauri::command(async)]
pub fn get_idle_limit(store: tauri::State<'_, Store>) -> u32 {
    parse(store.setting(KEY).ok().flatten())
}

#[tauri::command(async)]
pub fn set_idle_limit(store: tauri::State<'_, Store>, minutes: u32) -> Result<u32, AppError> {
    if !CHOICES.contains(&minutes) {
        return Err(app_err!("sessions.badIdleLimit", "Thời gian tự đóng không hợp lệ: {minutes} phút", minutes = minutes));
    }
    store.set_setting(KEY, &minutes.to_string()).map_err(|e| app_err!("sessions.saveFailed", "Không lưu được thời gian tự đóng: {detail}", detail = e))?;
    Ok(minutes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_limit_reads_only_offered_choices() {
        assert_eq!(parse(None), DEFAULT_MINUTES);
        assert_eq!(parse(Some("15".into())), 15);
        assert_eq!(parse(Some("0".into())), 0);
        assert_eq!(parse(Some("7".into())), DEFAULT_MINUTES);
        assert_eq!(parse(Some("abc".into())), DEFAULT_MINUTES);
        assert_eq!(limit_of(5), Duration::from_secs(300));
        assert!(limit_of(0) > Duration::from_secs(30 * 24 * 60 * 60));
    }
}
