//! Several accounts per agent (Cài đặt › Tài khoản).
//!
//! Every account other than `default` owns a folder `<app data>/accounts/<id>/` that the
//! agent runs with as `CLAUDE_CONFIG_DIR` or `CODEX_HOME`, so logins, sessions and limits
//! stay apart and several accounts stay signed in at once. `default` is the agent's own
//! configuration (`~/.claude`, `~/.codex`) and sets nothing. The list lives in the
//! `settings` table (key `accounts`) without secret values; those live in the keychain.
pub mod browser;
pub mod launch;
pub mod login;
pub mod secrets;

use crate::agents::adapters::AgentKind;
use crate::store::Store;
use crate::AppError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const DEFAULT: &str = "default";
const KEY: &str = "accounts";
/// The cc-gateway token of a subscription account.
pub const CC_TOKEN: &str = "cc-token";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AccountKind { Subscription, ApiKey, Gateway }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Target { Env, Settings }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigItem {
    pub key: String,
    /// Always `None` for a secret item, both stored and sent to the UI.
    pub value: Option<String>,
    pub secret: bool,
    pub target: Target,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViaGateway { pub url: String, pub enabled: bool }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub agent: AgentKind,
    pub name: String,
    pub kind: AccountKind,
    #[serde(default)]
    pub items: Vec<ConfigItem>,
    #[serde(default)]
    pub via_gateway: Option<ViaGateway>,
    #[serde(default)]
    pub created_at: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountsState {
    pub accounts: Vec<Account>,
    /// The account each agent uses for new sessions; missing means `default`.
    pub active: BTreeMap<AgentKind, String>,
    /// Claude's route: a gateway whose variables (`ANTHROPIC_BASE_URL`, token, models) go on top
    /// of whichever Claude account is used, so a signed-in plan reaches the gateway instead of
    /// Anthropic. None: Claude goes direct (or through the HTTP/SOCKS proxy).
    #[serde(default)]
    pub gateway: Option<String>,
}

impl AccountsState {
    pub fn find(&self, id: &str) -> Option<&Account> { self.accounts.iter().find(|a| a.id == id) }
    pub fn active_of(&self, agent: AgentKind) -> &str { self.active.get(&agent).map(String::as_str).unwrap_or(DEFAULT) }
    /// The gateway Claude goes through, when it still exists.
    pub fn gateway_route(&self) -> Option<&Account> {
        self.gateway.as_deref().and_then(|id| self.find(id)).filter(|a| a.agent == AgentKind::Claude && a.kind == AccountKind::Gateway)
    }
    /// Before routes, a gateway was picked as Claude's account: it becomes the route, and Claude
    /// goes back to its own sign-in.
    fn migrated(mut self) -> Self {
        let active = self.active_of(AgentKind::Claude).to_string();
        if self.gateway.is_none() && self.find(&active).is_some_and(|a| a.kind == AccountKind::Gateway) {
            self.gateway = Some(active);
            self.active.remove(&AgentKind::Claude);
        }
        self
    }
}

static ROOT: OnceLock<PathBuf> = OnceLock::new();

/// Where account folders live (`<app data>/accounts`). Set once at startup.
pub fn init(root: PathBuf) { let _ = ROOT.set(root); }

pub fn dir_of(id: &str) -> Option<PathBuf> { ROOT.get().and_then(|root| dir_in(root, id)) }

/// `<app data>/accounts` itself, once set.
pub(crate) fn dir_of_root() -> Option<PathBuf> { ROOT.get().cloned() }

fn dir_in(root: &Path, id: &str) -> Option<PathBuf> {
    (id != DEFAULT && valid_id(id)).then(|| root.join(id))
}

fn valid_id(id: &str) -> bool { !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') }

/// Why a pasted key is not kept: it changes how the whole process runs, takes over what
/// the app manages, or moves the agent's own configuration.
pub fn blocked(key: &str) -> Option<&'static str> {
    let root = key.split('.').next().unwrap_or(key);
    let upper = key.to_ascii_uppercase();
    if ["PATH", "NODE_OPTIONS", "HOME", "SHELL", "BASH_ENV"].contains(&upper.as_str()) || upper.starts_with("DYLD_") || upper.starts_with("LD_") {
        return Some("process");
    }
    if ["CLAUDE_CONFIG_DIR", "CODEX_HOME"].contains(&upper.as_str()) { return Some("config"); }
    // Settings that run a command of their own (`*Helper`, AWS refresh/export) count as permissions.
    if ["permissions", "hooks", "apiKeyHelper", "statusLine", "mcpServers", "awsAuthRefresh", "awsCredentialExport", "otelHeadersHelper"].contains(&root) {
        return Some("permissions");
    }
    None
}

/// `blocked` for one item: a Settings item named `env` (or `env.X`) is refused too, since it
/// would skip the checks on environment keys and the account's own `env` replaces it anyway.
pub fn blocked_item(item: &ConfigItem) -> Option<&'static str> {
    if item.target == Target::Settings && item.key.split('.').next() == Some("env") { return Some("process"); }
    blocked(&item.key)
}

fn now_ms() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }

fn unreadable(e: impl std::fmt::Display) -> AppError { app_err!("accounts.storeFailed", "Không lưu được danh sách tài khoản: {detail}", detail = e) }

pub fn load(store: &Store) -> AccountsState {
    store.setting(KEY).ok().flatten().and_then(|raw| serde_json::from_str::<AccountsState>(&raw).ok()).unwrap_or_default().migrated()
}

pub fn save_state(store: &Store, state: &AccountsState) -> Result<(), AppError> {
    let raw = serde_json::to_string(state).map_err(unreadable)?;
    store.set_setting(KEY, &raw).map_err(unreadable)
}

/// The secret keys an account keeps in the keychain.
pub fn secret_keys(account: &Account) -> Vec<String> {
    let mut keys: Vec<String> = account.items.iter().filter(|i| i.secret).map(|i| i.key.clone()).collect();
    if account.via_gateway.is_some() { keys.push(CC_TOKEN.into()); }
    keys
}

pub(crate) fn save_account_in(store: &Store, root: &Path, account: Account, secrets: BTreeMap<String, String>) -> Result<Account, AppError> {
    let mut account = account;
    account.name = account.name.trim().to_string();
    if account.name.is_empty() || account.name.chars().count() > 40 {
        return Err(app_err!("accounts.invalidName", "Tên tài khoản cần từ 1 đến 40 ký tự."));
    }
    let mut state = load(store);
    let old = state.find(&account.id).cloned();
    if old.is_none() {
        account.id = uuid::Uuid::new_v4().simple().to_string();
        account.created_at = now_ms();
    }
    account.items.retain(|i| blocked_item(i).is_none());
    for item in account.items.iter_mut().filter(|i| i.secret) { item.value = None; }
    let dir = dir_in(root, &account.id).ok_or_else(|| app_err!("accounts.notFound", "Không tìm thấy tài khoản."))?;
    create_private_dir(&dir)?;
    let keep = secret_keys(&account);
    for (key, value) in &secrets {
        if keep.contains(key) && !value.is_empty() { secrets::set(&account.id, key, value)?; }
    }
    if let Some(old) = &old {
        let gone: Vec<String> = secret_keys(old).into_iter().filter(|k| !keep.contains(k)).collect();
        secrets::delete_all(&account.id, &gone);
        account.created_at = old.created_at;
    }
    match state.accounts.iter_mut().find(|a| a.id == account.id) {
        Some(slot) => *slot = account.clone(),
        None => state.accounts.push(account.clone()),
    }
    save_state(store, &state)?;
    Ok(account)
}

pub(crate) fn create_private_dir(dir: &Path) -> Result<(), AppError> {
    let failed = |e: std::io::Error| app_err!("accounts.dirFailed", "Không tạo được thư mục tài khoản: {detail}", detail = e);
    std::fs::create_dir_all(dir).map_err(failed)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).map_err(failed)?;
    }
    Ok(())
}

/// The accounts (other than `default`) these live runs run as.
pub(crate) fn in_use(store: &Store, runs: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut used: Vec<String> = Vec::new();
    for account in runs.into_iter().filter_map(|run| store.account_of(&run).ok().flatten()) {
        if !used.contains(&account) { used.push(account); }
    }
    used
}

/// `in_use`: the accounts of live runs; theirs is not deleted under them.
pub(crate) fn delete_account_in(store: &Store, root: &Path, id: &str, in_use: &[String]) -> Result<(), AppError> {
    let mut state = load(store);
    let account = state.find(id).cloned().ok_or_else(|| app_err!("accounts.notFound", "Không tìm thấy tài khoản."))?;
    if in_use.iter().any(|a| a == id) {
        return Err(app_err!("accounts.inUse", "Tài khoản {name} đang được một agent dùng. Dừng agent đó rồi xoá lại.", name = account.name));
    }
    secrets::delete_all(id, &secret_keys(&account));
    state.accounts.retain(|a| a.id != id);
    state.active.retain(|_, active| active != id);
    save_state(store, &state)?;
    if let Some(dir) = dir_in(root, id) { let _ = std::fs::remove_dir_all(dir); }
    Ok(())
}

fn root() -> Result<&'static PathBuf, AppError> { ROOT.get().ok_or_else(|| app_err!("accounts.dirFailed", "Không tạo được thư mục tài khoản: {detail}", detail = "chưa có thư mục dữ liệu")) }

#[tauri::command(async)]
pub fn list_accounts(store: tauri::State<'_, Store>) -> AccountsState { load(&store) }

#[tauri::command(async)]
pub fn save_account(store: tauri::State<'_, Store>, account: Account, secrets: BTreeMap<String, String>) -> Result<Account, AppError> {
    save_account_in(&store, root()?, account, secrets)
}

#[tauri::command(async)]
pub fn delete_account(app: tauri::AppHandle, store: tauri::State<'_, Store>, id: String) -> Result<(), AppError> {
    use tauri::Manager;
    let used = in_use(&store, crate::tasks::live_run_ids(&app));
    delete_account_in(&store, root()?, &id, &used)?;
    // A session opened ahead of time is no run: it just goes.
    app.state::<crate::tasks::warm::WarmPool>().discard_account(&id);
    Ok(())
}

#[tauri::command(async)]
pub fn set_active_account(store: tauri::State<'_, Store>, agent: AgentKind, id: String) -> Result<AccountsState, AppError> {
    let mut state = load(&store);
    if id != DEFAULT && state.find(&id).is_none_or(|a| a.agent != agent) {
        return Err(app_err!("accounts.notFound", "Không tìm thấy tài khoản."));
    }
    if id == DEFAULT { state.active.remove(&agent); } else { state.active.insert(agent, id); }
    save_state(&store, &state)?;
    Ok(state)
}

/// Claude's route through a gateway, or None for none. The account stays as it is.
#[tauri::command(async)]
pub fn set_gateway_route(store: tauri::State<'_, Store>, id: Option<String>) -> Result<AccountsState, AppError> {
    let mut state = load(&store);
    if let Some(id) = &id {
        if state.find(id).is_none_or(|a| a.agent != AgentKind::Claude || a.kind != AccountKind::Gateway) {
            return Err(app_err!("accounts.notFound", "Không tìm thấy tài khoản."));
        }
    }
    state.gateway = id;
    save_state(&store, &state)?;
    Ok(state)
}

/// One secret value, only when the user presses Hiện.
#[tauri::command(async)]
pub fn reveal_account_secret(store: tauri::State<'_, Store>, id: String, key: String) -> Result<String, AppError> {
    let state = load(&store);
    let account = state.find(&id).ok_or_else(|| app_err!("accounts.notFound", "Không tìm thấy tài khoản."))?;
    if !secret_keys(account).contains(&key) { return Err(app_err!("accounts.notFound", "Không tìm thấy tài khoản.")); }
    Ok(secrets::get(&id, &key)?.unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tg-acc-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn item(key: &str, value: Option<&str>, secret: bool) -> ConfigItem {
        ConfigItem { key: key.into(), value: value.map(Into::into), secret, target: Target::Env }
    }
    fn gateway(id: &str) -> Account {
        Account { id: id.into(), agent: AgentKind::Claude, name: "tg-gateway".into(), kind: AccountKind::Gateway,
            items: vec![item("ANTHROPIC_BASE_URL", Some("https://gw.example"), false), item("ANTHROPIC_AUTH_TOKEN", Some("leak-me"), true)],
            via_gateway: None, created_at: 0 }
    }

    #[test]
    fn state_round_trips_without_secret_values() {
        let (store, root) = (Store::open_in_memory().unwrap(), root());
        let secrets = BTreeMap::from([("ANTHROPIC_AUTH_TOKEN".to_string(), "tgw_secret_value".to_string())]);
        let saved = save_account_in(&store, &root, gateway(""), secrets).unwrap();
        assert!(valid_id(&saved.id));
        let state = load(&store);
        let token = state.find(&saved.id).unwrap().items.iter().find(|i| i.key == "ANTHROPIC_AUTH_TOKEN").unwrap();
        assert_eq!(token.value, None);
        assert!(token.secret);
        assert_eq!(secrets::get(&saved.id, "ANTHROPIC_AUTH_TOKEN").unwrap().as_deref(), Some("tgw_secret_value"));
        let raw = store.setting(KEY).unwrap().unwrap();
        assert!(!raw.contains("tgw_secret_value") && !raw.contains("leak-me"), "{raw}");
        assert!(root.join(&saved.id).is_dir());
    }

    #[test]
    fn delete_removes_dir_and_secrets_and_active() {
        let (store, root) = (Store::open_in_memory().unwrap(), root());
        let secrets = BTreeMap::from([("ANTHROPIC_AUTH_TOKEN".to_string(), "t".to_string())]);
        let saved = save_account_in(&store, &root, gateway(""), secrets).unwrap();
        let mut state = load(&store);
        state.active.insert(AgentKind::Claude, saved.id.clone());
        save_state(&store, &state).unwrap();
        // The browser profile of its sign-in lives inside and goes with it.
        std::fs::create_dir_all(root.join(&saved.id).join("browser/Default")).unwrap();
        delete_account_in(&store, &root, &saved.id, &[]).unwrap();
        let state = load(&store);
        assert_eq!(state.active_of(AgentKind::Claude), DEFAULT);
        assert!(state.find(&saved.id).is_none());
        assert!(!root.join(&saved.id).exists());
        assert_eq!(secrets::get(&saved.id, "ANTHROPIC_AUTH_TOKEN").unwrap(), None);
        assert_eq!(delete_account_in(&store, &root, "nope", &[]).unwrap_err().code, "accounts.notFound");
    }

    #[test]
    fn blocked_keys_are_dropped_on_save() {
        let (store, root) = (Store::open_in_memory().unwrap(), root());
        let mut acc = gateway("");
        acc.items.push(item("NODE_OPTIONS", Some("--require x"), false));
        acc.items.push(ConfigItem { key: "permissions.defaultMode".into(), value: Some("bypassPermissions".into()), secret: false, target: Target::Settings });
        let saved = save_account_in(&store, &root, acc, BTreeMap::new()).unwrap();
        let keys: Vec<&str> = saved.items.iter().map(|i| i.key.as_str()).collect();
        assert_eq!(keys, ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"]);
        assert_eq!(blocked("NODE_OPTIONS"), Some("process"));
        assert_eq!(blocked("DYLD_INSERT_LIBRARIES"), Some("process"));
        assert_eq!(blocked("permissions.allow"), Some("permissions"));
        assert_eq!(blocked("CLAUDE_CONFIG_DIR"), Some("config"));
        assert_eq!(blocked("ANTHROPIC_MODEL"), None);
    }

    /// Review: deleting the account of a live run would pull its folder and secrets from
    /// under the agent; it is refused until the run ends.
    #[test]
    fn delete_refuses_an_account_in_use() {
        let (store, root) = (Store::open_in_memory().unwrap(), root());
        let saved = save_account_in(&store, &root, gateway(""), BTreeMap::new()).unwrap();
        for (id, account) in [("live", saved.id.as_str()), ("other", DEFAULT)] {
            store.insert_run(&crate::store::NewRun { id, agent: AgentKind::Claude, prompt: "p", cwd: "/tmp", started_at: 1 }).unwrap();
            store.set_run_account(id, account).unwrap();
        }
        assert_eq!(in_use(&store, ["other".to_string()]), Vec::<String>::new());
        let used = in_use(&store, ["live".to_string(), "other".to_string(), "gone".to_string()]);
        assert_eq!(used, vec![saved.id.clone()]);
        assert_eq!(delete_account_in(&store, &root, &saved.id, &used).unwrap_err().code, "accounts.inUse");
        assert!(load(&store).find(&saved.id).is_some());
        assert!(root.join(&saved.id).is_dir());
        delete_account_in(&store, &root, &saved.id, &[]).unwrap();
        assert!(load(&store).find(&saved.id).is_none());
    }

    /// Review: settings keys that run commands, `BASH_ENV`, and a Settings item named `env`
    /// (it would bypass the env checks, then be overwritten by the account's own `env`).
    #[test]
    fn command_keys_and_settings_env_are_blocked() {
        for key in ["awsAuthRefresh", "awsCredentialExport", "otelHeadersHelper", "apiKeyHelper"] {
            assert_eq!(blocked(key), Some("permissions"), "{key}");
        }
        assert_eq!(blocked("BASH_ENV"), Some("process"));
        let settings = |key: &str| ConfigItem { key: key.into(), value: Some("{}".into()), secret: false, target: Target::Settings };
        assert!(blocked_item(&settings("env")).is_some());
        assert!(blocked_item(&settings("env.NODE_OPTIONS")).is_some());
        assert!(blocked_item(&settings("environment")).is_none());
        assert!(blocked_item(&item("ANTHROPIC_MODEL", Some("x"), false)).is_none());
        let (store, root) = (Store::open_in_memory().unwrap(), root());
        let mut acc = gateway("");
        acc.items.push(settings("env.PATH"));
        acc.items.push(settings("awsAuthRefresh"));
        acc.items.push(item("BASH_ENV", Some("/tmp/x"), false));
        let saved = save_account_in(&store, &root, acc, BTreeMap::new()).unwrap();
        let keys: Vec<&str> = saved.items.iter().map(|i| i.key.as_str()).collect();
        assert_eq!(keys, ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"]);
    }

    #[test]
    fn names_are_checked() {
        let (store, root) = (Store::open_in_memory().unwrap(), root());
        let mut acc = gateway("");
        acc.name = "  ".into();
        assert_eq!(save_account_in(&store, &root, acc, BTreeMap::new()).unwrap_err().code, "accounts.invalidName");
    }
}
