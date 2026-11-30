//! The error every Tauri command returns: a code the UI translates (`err.<code>`), its
//! parameters, and the Vietnamese sentence used for logs, diagnostics and the CLI.
//! Keep in sync with `AppError` in `src/app/core/protocol.ts`.

use serde_json::{Map, Value};

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    /// "workspace.notOpened"; "unknown" for errors not converted yet.
    pub code: &'static str,
    pub params: Map<String, Value>,
    /// The Vietnamese sentence used today: logs, eprintln!, diagnostics, CLI.
    pub message: String,
}

impl AppError {
    /// Code for errors that still arrive as plain text.
    pub const UNKNOWN: &'static str = "unknown";

    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, params: Map::new(), message: message.into() }
    }
}

impl From<String> for AppError {
    fn from(message: String) -> Self { Self::new(Self::UNKNOWN, message) }
}

impl From<&str> for AppError {
    fn from(message: &str) -> Self { Self::new(Self::UNKNOWN, message) }
}

/// Helpers that still return `String` keep compiling when they call one that returns `AppError`.
impl From<AppError> for String {
    fn from(e: AppError) -> Self { e.message }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { f.write_str(&self.message) }
}

impl std::error::Error for AppError {}

/// `app_err!("workspace.missingDir", "Thư mục không tồn tại: {path}", path = p.display())`
/// formats `message` with the named args and stores each one in `params` as a string.
/// Every code needs a key `err.<code>` in `src/app/i18n/vi/errors-*.ts` (`npm run check:i18n`).
#[macro_export]
macro_rules! app_err {
    ($code:literal, $fmt:literal $(, $name:ident = $value:expr)* $(,)?) => {{
        #[allow(unused_mut)]
        let mut params = ::serde_json::Map::new();
        $(
            let $name = $value;
            params.insert(stringify!($name).to_string(), ::serde_json::Value::String(($name).to_string()));
        )*
        $crate::AppError { code: $code, params, message: format!($fmt $(, $name = $name)*) }
    }};
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_err_serializes_code_params_and_message() {
        let err = app_err!("workspace.missingDir", "Thư mục không tồn tại: {path}", path = "/x");
        assert_eq!(
            serde_json::to_value(&err).unwrap(),
            serde_json::json!({"code": "workspace.missingDir", "params": {"path": "/x"}, "message": "Thư mục không tồn tại: /x"})
        );
    }

    #[test]
    fn app_err_without_params_has_an_empty_map() {
        let err = app_err!("task.sessionClosed", "Phiên này đã đóng.");
        assert_eq!(serde_json::to_value(&err).unwrap()["params"], serde_json::json!({}));
    }

    #[test]
    fn plain_text_becomes_unknown_and_back() {
        let err = AppError::from("Lỗi".to_string());
        assert_eq!(err.code, "unknown");
        assert!(err.params.is_empty());
        assert_eq!(err.to_string(), "Lỗi");
        assert_eq!(AppError::from("Lỗi").code, "unknown");
        assert_eq!(String::from(err.clone()), err.message);
    }
}
