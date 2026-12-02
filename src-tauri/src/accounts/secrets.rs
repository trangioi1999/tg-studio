//! Secret values of accounts and the proxy, in the OS keychain (macOS Keychain, Windows
//! Credential Manager, Linux keyutils backed by Secret Service so it survives a reboot).
//! Nothing here is ever written to SQLite or a log.
use crate::AppError;

const SERVICE: &str = "tg-studio";

fn entry_name(account: &str, key: &str) -> String { format!("{account}/{key}") }

pub fn set(account: &str, key: &str, value: &str) -> Result<(), AppError> {
    backend::set(&entry_name(account, key), value)
}

pub fn get(account: &str, key: &str) -> Result<Option<String>, AppError> {
    backend::get(&entry_name(account, key))
}

pub fn delete(account: &str, key: &str) {
    backend::delete(&entry_name(account, key));
}

pub fn delete_all(account: &str, keys: &[String]) {
    for key in keys { delete(account, key); }
}

#[cfg_attr(test, allow(dead_code))]
fn failed(detail: impl std::fmt::Display) -> AppError {
    app_err!("accounts.keychainFailed", "Không dùng được Keychain: {detail}", detail = detail)
}

#[cfg(not(test))]
mod backend {
    use super::{failed, SERVICE};
    use crate::AppError;

    fn entry(name: &str) -> Result<keyring::Entry, AppError> { keyring::Entry::new(SERVICE, name).map_err(failed) }

    pub fn set(name: &str, value: &str) -> Result<(), AppError> { entry(name)?.set_password(value).map_err(failed) }

    pub fn get(name: &str) -> Result<Option<String>, AppError> {
        match entry(name)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(failed(e)),
        }
    }

    pub fn delete(name: &str) { if let Ok(e) = entry(name) { let _ = e.delete_credential(); } }
}

/// Tests never touch the real keychain.
#[cfg(test)]
mod backend {
    use crate::AppError;
    use std::collections::HashMap;
    use std::sync::Mutex;

    static STORE: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

    pub fn set(name: &str, value: &str) -> Result<(), AppError> {
        STORE.lock().unwrap().get_or_insert_with(HashMap::new).insert(name.into(), value.into());
        Ok(())
    }
    pub fn get(name: &str) -> Result<Option<String>, AppError> {
        Ok(STORE.lock().unwrap().get_or_insert_with(HashMap::new).get(name).cloned())
    }
    pub fn delete(name: &str) { STORE.lock().unwrap().get_or_insert_with(HashMap::new).remove(name); }
    #[allow(dead_code)]
    fn _unused() -> &'static str { super::SERVICE }
}
