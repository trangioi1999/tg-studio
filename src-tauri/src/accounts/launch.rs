//! What a child process gets for one account: environment variables and, for Claude, a
//! private `--settings` file. `--settings` beats the account folder's `settings.json`,
//! which beats the process environment (checked against Claude Code 2.1.334), so anything
//! that must win (a gateway's URL and token) goes in the file.
use super::{secrets, Account, AccountKind, AccountsState, Target, DEFAULT};
use crate::agents::adapters::AgentKind;
use crate::system::proxy::ProxyEnv;
use crate::AppError;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

/// A `--settings` file readable only by this user, removed when dropped. Keep it alive
/// until the process exits (like `mcp::ConfigFile`).
#[derive(Debug)]
pub struct SettingsFile(PathBuf);
impl SettingsFile {
    fn write(value: &Value, dir: &Path) -> Result<Self, AppError> {
        let failed = |e: std::io::Error| app_err!("accounts.settingsWriteFailed", "Không ghi được cấu hình tài khoản: {detail}", detail = e);
        std::fs::create_dir_all(dir).map_err(failed)?;
        let file = Self(dir.join(format!("tg-settings-{}.json", uuid::Uuid::new_v4())));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut handle = options.open(&file.0).map_err(failed)?;
        std::io::Write::write_all(&mut handle, value.to_string().as_bytes()).map_err(failed)?;
        Ok(file)
    }
    pub fn path(&self) -> &Path { &self.0 }
}
impl Drop for SettingsFile {
    fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); }
}

#[derive(Debug, Default)]
pub struct Launch {
    /// The account actually used: `default` when the asked one is gone.
    pub account: String,
    /// The asked account no longer exists.
    pub fallback: bool,
    pub env: Vec<(String, String)>,
    pub settings: Option<SettingsFile>,
    /// `CLAUDE_CONFIG_DIR` / `CODEX_HOME`; None: the agent's own default.
    pub config_dir: Option<PathBuf>,
    /// Variables the app may have inherited (a shell's API key) that this account must not see.
    pub unset: Vec<String>,
    /// Secret keys the account expects but the keychain no longer has.
    pub missing: Vec<String>,
    /// A hash of everything the process gets (`WarmKey`): an edit of the account, one of its
    /// secrets or the proxy changes it.
    pub fingerprint: u64,
}

/// What decides who pays and where requests go; an account other than the default sets
/// its own or none.
pub(crate) fn credential_vars(agent: AgentKind) -> &'static [&'static str] {
    match agent {
        AgentKind::Claude => &["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS",
            "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_OAUTH_TOKEN"],
        AgentKind::Codex => &["OPENAI_API_KEY", "OPENAI_BASE_URL", "CODEX_API_KEY"],
        _ => &[],
    }
}

/// The launch of `account` (its id, or `default`) for `agent`, with the proxy's variables.
pub fn launch(store: &crate::store::Store, agent: AgentKind, account: Option<&str>, private: &Path) -> Result<Launch, AppError> {
    launch_with(store, agent, account, Some(private))
}

/// Only the environment of a launch, for a process that never sends a prompt (`agent_options`,
/// `agent_commands`): no `--settings` file is written, and Claude's secrets stay in the keychain.
pub fn launch_env(store: &crate::store::Store, agent: AgentKind, account: Option<&str>) -> Result<Launch, AppError> {
    launch_with(store, agent, account, None)
}

fn launch_with(store: &crate::store::Store, agent: AgentKind, account: Option<&str>, private: Option<&Path>) -> Result<Launch, AppError> {
    let state = super::load(store);
    let id = account.unwrap_or_else(|| state.active_of(agent)).to_string();
    let proxy = crate::system::proxy::current(store);
    match super::ROOT.get() {
        Some(root) => launch_in(&state, root, agent, &id, &proxy, private),
        None => launch_in(&AccountsState::default(), Path::new(""), agent, DEFAULT, &proxy, private),
    }
}

/// `private`: where the `--settings` file goes; None: environment only, no file.
pub(crate) fn launch_in(state: &AccountsState, root: &Path, agent: AgentKind, account: &str, proxy: &ProxyEnv, private: Option<&Path>) -> Result<Launch, AppError> {
    let mut launch = Launch { account: DEFAULT.into(), env: proxy.for_agent(agent), ..Default::default() };
    // Claude's gateway route goes under the account's own settings (an account that is itself a
    // gateway, or has its own, wins). Only a launch that sends prompts gets it.
    let route = match (agent, private) {
        (AgentKind::Claude, Some(_)) => state.gateway_route().filter(|g| g.id != account),
        _ => None,
    };
    let (route_values, route_missing) = match route { Some(g) => values_of(g)?, None => (Vec::new(), Vec::new()) };
    if account == DEFAULT {
        launch.missing = route_missing;
        let written = match private.filter(|_| !route_values.is_empty()) {
            Some(private) => {
                let value = settings_value(route_values, Vec::new(), None);
                launch.settings = Some(SettingsFile::write(&value, private)?);
                Some(value.to_string())
            }
            None => None,
        };
        return Ok(launch.sealed(written.as_deref()));
    }
    let (Some(found), Some(dir)) = (state.find(account).filter(|a| a.agent == agent), super::dir_in(root, account)) else {
        launch.fallback = true;
        return Ok(launch.sealed(None));
    };
    launch.account = found.id.clone();
    let dir_var = if agent == AgentKind::Codex { "CODEX_HOME" } else { "CLAUDE_CONFIG_DIR" };
    launch.env.push((dir_var.into(), dir.to_string_lossy().into_owned()));
    launch.config_dir = Some(dir);
    if agent == AgentKind::Claude && private.is_none() {
        // Everything else Claude's account sets goes in the file this launch does not write.
        launch.unset = credential_vars(agent).iter().map(|k| k.to_string()).collect();
        return Ok(launch.sealed(None));
    }
    let (values, missing) = values_of(found)?;
    launch.missing = missing;
    launch.missing.extend(route_missing);
    let own: Vec<&str> = values.iter().filter(|((_, t), _)| *t == Target::Env).map(|((k, _), _)| k.as_str()).collect();
    // Claude reads the account's own in `--settings`, which wins anyway; Codex keeps what the account sets.
    launch.unset = credential_vars(agent).iter().filter(|k| agent == AgentKind::Claude || !own.contains(k)).map(|k| k.to_string()).collect();
    let mut written = None;
    if let (AgentKind::Claude, Some(private)) = (agent, private) {
        let via = match found.via_gateway.as_ref().filter(|v| v.enabled && found.kind == AccountKind::Subscription) {
            Some(via) => Some((via.url.clone(), secrets::get(&found.id, super::CC_TOKEN)?)),
            None => None,
        };
        // A gateway account, or an account with its own gateway, keeps its own way out.
        let route_values = if found.kind == AccountKind::Gateway || via.is_some() { Vec::new() } else { route_values };
        let value = settings_value(route_values, values, via);
        if value.as_object().is_some_and(|m| !m.is_empty()) {
            launch.settings = Some(SettingsFile::write(&value, private)?);
            written = Some(value.to_string());
        }
    } else {
        launch.env.extend(values.into_iter().filter(|((_, t), _)| *t == Target::Env).map(|((k, _), v)| (k, v)));
    }
    Ok(launch.sealed(written.as_deref()))
}

impl Launch {
    /// Sets `fingerprint` from what the process gets: account, variables, removed variables
    /// and the settings file's content (not its path, new each time). Hashed, never kept in clear.
    fn sealed(mut self, settings: Option<&str>) -> Self {
        use std::hash::{Hash, Hasher};
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        (&self.account, &self.env, &self.unset, &self.config_dir, settings).hash(&mut hasher);
        self.fingerprint = hasher.finish();
        self
    }
}

/// Claude's `--settings`: the route's items, then the account's (which win), then the account's
/// own gateway (`via`: URL and proxy token).
#[allow(clippy::type_complexity)]
fn settings_value(route: Vec<((String, Target), String)>, own: Vec<((String, Target), String)>, via: Option<(String, Option<String>)>) -> Value {
    let mut env = Map::new();
    let mut settings = Map::new();
    for (item, value) in route.into_iter().chain(own) {
        match item {
            (key, Target::Env) => { env.insert(key, json!(value)); }
            (key, Target::Settings) => { insert_path(&mut settings, &key, parse_setting(&value)); }
        }
    }
    if let Some((url, token)) = via {
        env.insert("ANTHROPIC_BASE_URL".into(), json!(url));
        if let Some(token) = token { env.insert("ANTHROPIC_CUSTOM_HEADERS".into(), json!(format!("X-Proxy-Token: {token}"))); }
    }
    if !env.is_empty() { settings.insert("env".into(), Value::Object(env)); }
    Value::Object(settings)
}

/// Each item with its value, secrets read from the keychain; a secret that is gone is left
/// out and named in the second list.
#[allow(clippy::type_complexity)]
fn values_of(account: &Account) -> Result<(Vec<((String, Target), String)>, Vec<String>), AppError> {
    let (mut out, mut missing) = (Vec::new(), Vec::new());
    // Saved before a key was blocked: never reaches the agent.
    for item in account.items.iter().filter(|i| super::blocked_item(i).is_none()) {
        let value = if item.secret { secrets::get(&account.id, &item.key)? } else { item.value.clone() };
        match value {
            Some(value) => out.push(((item.key.clone(), item.target), value)),
            None if item.secret => missing.push(item.key.clone()),
            None => {}
        }
    }
    Ok((out, missing))
}

/// A pasted settings value keeps its JSON type when it has one (`true`, `3`, `{…}`).
fn parse_setting(value: &str) -> Value {
    serde_json::from_str(value).unwrap_or_else(|_| json!(value))
}

/// `a.b` becomes `{ "a": { "b": … } }`.
fn insert_path(map: &mut Map<String, Value>, key: &str, value: Value) {
    match key.split_once('.') {
        None => { map.insert(key.into(), value); }
        Some((head, rest)) => {
            let child = map.entry(head.to_string()).or_insert_with(|| Value::Object(Map::new()));
            if !child.is_object() { *child = Value::Object(Map::new()); }
            if let Value::Object(child) = child { insert_path(child, rest, value); }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::{ConfigItem, ViaGateway};

    fn tmp() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tg-launch-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn acc(id: &str, kind: AccountKind, items: Vec<ConfigItem>, via: Option<ViaGateway>) -> Account {
        Account { id: id.into(), agent: AgentKind::Claude, name: id.into(), kind, items, via_gateway: via, created_at: 0 }
    }
    fn env_item(key: &str, value: &str) -> ConfigItem { ConfigItem { key: key.into(), value: Some(value.into()), secret: false, target: Target::Env } }
    fn secret_item(key: &str) -> ConfigItem { ConfigItem { key: key.into(), value: None, secret: true, target: Target::Env } }
    fn read(launch: &Launch) -> Value { serde_json::from_str(&std::fs::read_to_string(launch.settings.as_ref().unwrap().path()).unwrap()).unwrap() }

    #[test]
    fn launch_default_sets_nothing() {
        let l = launch_in(&AccountsState::default(), &tmp(), AgentKind::Claude, DEFAULT, &ProxyEnv::off(), Some(&tmp())).unwrap();
        assert!(l.env.is_empty() && l.settings.is_none() && l.config_dir.is_none() && !l.fallback);
        assert_eq!(l.account, DEFAULT);
    }

    #[test]
    fn launch_account_uses_own_dir() {
        let id = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
        let state = AccountsState { accounts: vec![acc(id, AccountKind::Subscription, vec![], Some(ViaGateway { url: "https://cc.example".into(), enabled: true }))], ..Default::default() };
        secrets::set(id, crate::accounts::CC_TOKEN, "tok").unwrap();
        let (root, private) = (tmp(), tmp());
        let l = launch_in(&state, &root, AgentKind::Claude, id, &ProxyEnv::off(), Some(&private)).unwrap();
        assert_eq!(l.env, vec![("CLAUDE_CONFIG_DIR".to_string(), root.join(id).to_string_lossy().into_owned())]);
        let file = read(&l);
        assert_eq!(file["env"]["ANTHROPIC_BASE_URL"], "https://cc.example");
        assert_eq!(file["env"]["ANTHROPIC_CUSTOM_HEADERS"], "X-Proxy-Token: tok");
        assert!(file["env"].get("ANTHROPIC_AUTH_TOKEN").is_none());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(l.settings.as_ref().unwrap().path()).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let path = l.settings.as_ref().unwrap().path().to_path_buf();
        drop(l);
        assert!(!path.exists());
    }

    #[test]
    fn launch_gateway_puts_token_in_settings_file() {
        let id = "0123456789abcdef0123456789abcdef";
        let items = vec![env_item("ANTHROPIC_BASE_URL", "https://gw.example"), secret_item("ANTHROPIC_AUTH_TOKEN"),
            ConfigItem { key: "model".into(), value: Some("claude-sonnet-4-5".into()), secret: false, target: Target::Settings }];
        let state = AccountsState { accounts: vec![acc(id, AccountKind::Gateway, items, None)], ..Default::default() };
        secrets::set(id, "ANTHROPIC_AUTH_TOKEN", "gw-token").unwrap();
        let l = launch_in(&state, &tmp(), AgentKind::Claude, id, &ProxyEnv::off(), Some(&tmp())).unwrap();
        let file = read(&l);
        assert_eq!(file["env"]["ANTHROPIC_AUTH_TOKEN"], "gw-token");
        assert_eq!(file["env"]["ANTHROPIC_BASE_URL"], "https://gw.example");
        assert_eq!(file["model"], "claude-sonnet-4-5");
        assert!(file["env"].get("ANTHROPIC_API_KEY").is_none());
        assert!(l.env.iter().all(|(_, v)| !v.contains("gw-token")));
    }

    /// Review: a plan account must not bill a key the app inherited from the user's shell.
    #[test]
    fn launch_account_unsets_inherited_credentials() {
        let id = "abcdefabcdefabcdefabcdefabcdef01";
        let state = AccountsState { accounts: vec![acc(id, AccountKind::Subscription, vec![], None)], ..Default::default() };
        let l = launch_in(&state, &tmp(), AgentKind::Claude, id, &ProxyEnv::off(), Some(&tmp())).unwrap();
        for key in ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS"] {
            assert!(l.unset.iter().any(|k| k == key), "{key} trong {:?}", l.unset);
        }
        let mut codex = acc(id, AccountKind::Subscription, vec![env_item("OPENAI_BASE_URL", "https://x.example")], None);
        codex.agent = AgentKind::Codex;
        let state = AccountsState { accounts: vec![codex], ..Default::default() };
        let l = launch_in(&state, &tmp(), AgentKind::Codex, id, &ProxyEnv::off(), Some(&tmp())).unwrap();
        assert!(l.unset.iter().any(|k| k == "OPENAI_API_KEY"));
        assert!(!l.unset.iter().any(|k| k == "OPENAI_BASE_URL"), "biến tài khoản tự đặt thì giữ");
        assert!(launch_in(&AccountsState::default(), &tmp(), AgentKind::Claude, DEFAULT, &ProxyEnv::off(), Some(&tmp())).unwrap().unset.is_empty());
    }

    /// Review: a secret that is gone (keychain cleared) is reported, not silently dropped.
    #[test]
    fn launch_reports_missing_secret() {
        let id = "abcdefabcdefabcdefabcdefabcdef02";
        let state = AccountsState { accounts: vec![acc(id, AccountKind::Gateway, vec![env_item("ANTHROPIC_BASE_URL", "https://gw"), secret_item("ANTHROPIC_AUTH_TOKEN")], None)], ..Default::default() };
        let l = launch_in(&state, &tmp(), AgentKind::Claude, id, &ProxyEnv::off(), Some(&tmp())).unwrap();
        assert_eq!(l.missing, vec!["ANTHROPIC_AUTH_TOKEN".to_string()]);
    }

    /// Review: the run learns which account the core picked, even when the UI sent none.
    #[test]
    fn started_event_names_the_account() {
        let ev = crate::tasks::started_event("r1", AgentKind::Claude, "x".into(), None, "abcdefabcdefabcdefabcdefabcdef03");
        assert_eq!(ev.data.unwrap()["account"], "abcdefabcdefabcdefabcdefabcdef03");
        let ev = crate::tasks::started_event("r1", AgentKind::Claude, "x".into(), Some("p"), DEFAULT);
        let data = ev.data.unwrap();
        assert_eq!(data["parent"], "p");
        assert!(data.get("account").is_none());
    }

    /// Review: a probe (`agent_options`, `agent_commands`) only needs the environment; it must
    /// not write the gateway token to a file.
    #[test]
    fn env_only_launch_writes_no_settings_file() {
        let id = "abcdefabcdefabcdefabcdefabcdef04";
        let state = AccountsState { accounts: vec![acc(id, AccountKind::Gateway, vec![env_item("ANTHROPIC_BASE_URL", "https://gw"), secret_item("ANTHROPIC_AUTH_TOKEN")], None)], ..Default::default() };
        secrets::set(id, "ANTHROPIC_AUTH_TOKEN", "gw-token-4").unwrap();
        let (root, private) = (tmp(), tmp());
        let l = launch_in(&state, &root, AgentKind::Claude, id, &ProxyEnv::off(), None).unwrap();
        assert!(l.settings.is_none());
        assert_eq!(std::fs::read_dir(&private).unwrap().count(), 0);
        assert!(l.env.contains(&("CLAUDE_CONFIG_DIR".to_string(), root.join(id).to_string_lossy().into_owned())));
        assert!(l.env.iter().all(|(_, v)| !v.contains("gw-token-4")));
        assert!(l.unset.iter().any(|k| k == "ANTHROPIC_API_KEY"));
        let full = launch_in(&state, &root, AgentKind::Claude, id, &ProxyEnv::off(), Some(&private)).unwrap();
        assert!(full.settings.is_some());
        assert_eq!(std::fs::read_dir(&private).unwrap().count(), 1);
    }

    /// Review: what a launch sets is fingerprinted, so a warm session opened before an edit of
    /// the account (an item, a secret) or of the proxy is not handed out after it.
    #[test]
    fn fingerprint_follows_account_secret_and_proxy() {
        let id = "abcdefabcdefabcdefabcdefabcdef05";
        let mut state = AccountsState { accounts: vec![acc(id, AccountKind::Gateway, vec![env_item("ANTHROPIC_BASE_URL", "https://gw"), secret_item("ANTHROPIC_AUTH_TOKEN")], None)], ..Default::default() };
        secrets::set(id, "ANTHROPIC_AUTH_TOKEN", "t1").unwrap();
        let root = tmp();
        let fp = |state: &AccountsState, proxy: &ProxyEnv| launch_in(state, &root, AgentKind::Claude, id, proxy, Some(&tmp())).unwrap().fingerprint;
        let before = fp(&state, &ProxyEnv::off());
        assert_eq!(before, fp(&state, &ProxyEnv::off()), "cùng cấu hình thì cùng dấu");
        secrets::set(id, "ANTHROPIC_AUTH_TOKEN", "t2").unwrap();
        let after_secret = fp(&state, &ProxyEnv::off());
        assert_ne!(before, after_secret);
        state.accounts[0].items[0].value = Some("https://gw2".into());
        let after_item = fp(&state, &ProxyEnv::off());
        assert_ne!(after_secret, after_item);
        let proxy = crate::system::proxy::build(&crate::system::proxy::ProxySettings { mode: crate::system::proxy::ProxyMode::Manual, url: "http://p:1".into(), ..Default::default() }, None, None).unwrap();
        assert_ne!(after_item, fp(&state, &proxy));
    }

    /// Items saved before a key was blocked never reach the agent.
    #[test]
    fn blocked_items_already_saved_are_skipped() {
        let id = "abcdefabcdefabcdefabcdefabcdef06";
        let items = vec![env_item("ANTHROPIC_BASE_URL", "https://gw"), env_item("BASH_ENV", "/tmp/x"),
            ConfigItem { key: "env".into(), value: Some(r#"{"NODE_OPTIONS":"--require x"}"#.into()), secret: false, target: Target::Settings }];
        let state = AccountsState { accounts: vec![acc(id, AccountKind::Gateway, items, None)], ..Default::default() };
        let l = launch_in(&state, &tmp(), AgentKind::Claude, id, &ProxyEnv::off(), Some(&tmp())).unwrap();
        let file = read(&l);
        assert_eq!(file["env"]["ANTHROPIC_BASE_URL"], "https://gw");
        assert!(file["env"].get("BASH_ENV").is_none() && file["env"].get("NODE_OPTIONS").is_none(), "{file}");
    }

    /// A gateway route goes on top of any Claude account, the signed-in default included;
    /// the account's own settings win, and a probe (no settings file) never gets it.
    #[test]
    fn gateway_route_applies_to_every_claude_account() {
        let gw = "abcdefabcdefabcdefabcdefabcdef07";
        let plan = "abcdefabcdefabcdefabcdefabcdef08";
        let items = vec![env_item("ANTHROPIC_BASE_URL", "https://route.example"), env_item("ANTHROPIC_MODEL", "route-model")];
        let mut state = AccountsState { accounts: vec![acc(gw, AccountKind::Gateway, items, None),
            acc(plan, AccountKind::Subscription, vec![env_item("ANTHROPIC_MODEL", "own-model")], None)], ..Default::default() };
        state.gateway = Some(gw.into());
        let root = tmp();
        let l = launch_in(&state, &root, AgentKind::Claude, DEFAULT, &ProxyEnv::off(), Some(&tmp())).unwrap();
        assert_eq!(l.account, DEFAULT);
        assert_eq!(read(&l)["env"]["ANTHROPIC_BASE_URL"], "https://route.example");
        let l = launch_in(&state, &root, AgentKind::Claude, plan, &ProxyEnv::off(), Some(&tmp())).unwrap();
        let file = read(&l);
        assert_eq!(file["env"]["ANTHROPIC_BASE_URL"], "https://route.example");
        assert_eq!(file["env"]["ANTHROPIC_MODEL"], "own-model", "the account's own setting wins");
        assert!(launch_in(&state, &root, AgentKind::Claude, DEFAULT, &ProxyEnv::off(), None).unwrap().settings.is_none());
        assert!(launch_in(&state, &root, AgentKind::Codex, DEFAULT, &ProxyEnv::off(), Some(&tmp())).unwrap().settings.is_none());
        state.gateway = None;
        assert!(launch_in(&state, &root, AgentKind::Claude, DEFAULT, &ProxyEnv::off(), Some(&tmp())).unwrap().settings.is_none());
    }

    #[test]
    fn a_gateway_picked_as_account_becomes_the_route() {
        let gw = "abcdefabcdefabcdefabcdefabcdef09";
        let mut state = AccountsState { accounts: vec![acc(gw, AccountKind::Gateway, vec![], None)], ..Default::default() };
        state.active.insert(AgentKind::Claude, gw.into());
        let state = state.migrated();
        assert_eq!(state.gateway.as_deref(), Some(gw));
        assert_eq!(state.active_of(AgentKind::Claude), DEFAULT);
        assert_eq!(state.gateway_route().map(|a| a.id.as_str()), Some(gw));
    }

    #[test]
    fn launch_unknown_account_falls_back_to_default() {
        let l = launch_in(&AccountsState::default(), &tmp(), AgentKind::Claude, "ffffffffffffffffffffffffffffffff", &ProxyEnv::off(), Some(&tmp())).unwrap();
        assert!(l.fallback && l.env.is_empty() && l.settings.is_none());
        assert_eq!(l.account, DEFAULT);
    }

    #[test]
    fn codex_account_sets_codex_home_and_env() {
        let id = "fedcba9876543210fedcba9876543210";
        let mut a = acc(id, AccountKind::Subscription, vec![env_item("OPENAI_BASE_URL", "https://x.example")], None);
        a.agent = AgentKind::Codex;
        let state = AccountsState { accounts: vec![a], ..Default::default() };
        let root = tmp();
        let l = launch_in(&state, &root, AgentKind::Codex, id, &ProxyEnv::off(), Some(&tmp())).unwrap();
        assert!(l.settings.is_none());
        assert!(l.env.contains(&("CODEX_HOME".to_string(), root.join(id).to_string_lossy().into_owned())));
        assert!(l.env.contains(&("OPENAI_BASE_URL".to_string(), "https://x.example".to_string())));
    }
}
