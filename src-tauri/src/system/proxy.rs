//! The network proxy agents go through (Cài đặt › Mạng). Off by default: agents connect as
//! they do when run from a terminal. The password lives in the keychain (`accounts::secrets`,
//! account `proxy`), never in SQLite.
use crate::agents::adapters::AgentKind;
use crate::store::Store;
use crate::AppError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Always direct, whatever the user lists: a gateway or MCP server on this machine.
const LOCAL: [&str; 3] = ["localhost", "127.0.0.1", "::1"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ProxyMode { #[default] Off, System, Manual }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxySettings {
    pub mode: ProxyMode,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub no_proxy: String,
    /// The agents that go through it.
    #[serde(default = "all_agents")]
    pub agents: Vec<AgentKind>,
    /// Whether a password is saved (its value never leaves the keychain).
    #[serde(default)]
    pub has_password: bool,
    /// Whether System mode finds a proxy here: macOS reads its own settings; elsewhere only
    /// `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` in the app's environment. Set by `get_proxy`.
    #[serde(default)]
    pub system_supported: bool,
    /// The saved proxy (`ProxyEntry::id`) Manual mode uses; its password is that entry's.
    #[serde(default)]
    pub active: Option<String>,
    /// Manual mode, one way per agent: the saved proxy each agent goes through. An agent left
    /// out goes direct. Settings saved before this existed fill it from `active` and `agents`.
    #[serde(default)]
    pub routes: BTreeMap<AgentKind, String>,
}

/// One saved proxy (Cài đặt › Proxy). Mạng picks one; its password stays in the keychain.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyEntry {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub url: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub no_proxy: String,
    #[serde(default)]
    pub has_password: bool,
    /// The last check: None until tested.
    #[serde(default)]
    pub tested: Option<bool>,
}

fn all_agents() -> Vec<AgentKind> { AgentKind::ALL.to_vec() }

impl Default for ProxySettings {
    fn default() -> Self { Self { mode: ProxyMode::Off, url: String::new(), username: String::new(), no_proxy: String::new(), agents: all_agents(), has_password: false, system_supported: false, active: None, routes: BTreeMap::new() } }
}

/// The proxy variables for the processes of one spawn, per agent.
#[derive(Debug, Clone, Default)]
pub struct ProxyEnv { vars: BTreeMap<AgentKind, Vec<(String, String)>> }

impl ProxyEnv {
    pub fn off() -> Self { Self::default() }

    /// The variables this agent gets; nothing when it goes direct.
    pub fn for_agent(&self, agent: AgentKind) -> Vec<(String, String)> {
        self.vars.get(&agent).cloned().unwrap_or_default()
    }
}

/// A proxy macOS reports (`scutil --proxy`): its URL and the hosts that skip it.
#[derive(Debug, Clone, PartialEq)]
pub struct SystemProxy { pub url: String, pub exceptions: Vec<String> }

pub fn parse_scutil(text: &str) -> Option<SystemProxy> {
    let mut fields = std::collections::HashMap::new();
    let mut exceptions = Vec::new();
    let mut in_list = false;
    for line in text.lines().map(str::trim) {
        if line.starts_with("ExceptionsList") { in_list = true; continue; }
        if in_list {
            if line.starts_with('}') { in_list = false; continue; }
            if let Some((_, v)) = line.split_once(" : ") { exceptions.push(v.trim().to_string()); }
            continue;
        }
        if let Some((k, v)) = line.split_once(" : ") { fields.insert(k.trim().to_string(), v.trim().to_string()); }
    }
    let pick = |enable: &str, host: &str, port: &str, scheme: &str| {
        (fields.get(enable).map(String::as_str) == Some("1")).then(|| fields.get(host).map(|h| match fields.get(port) {
            Some(p) => format!("{scheme}://{h}:{p}"),
            None => format!("{scheme}://{h}"),
        })).flatten()
    };
    let url = pick("HTTPSEnable", "HTTPSProxy", "HTTPSPort", "http")
        .or_else(|| pick("HTTPEnable", "HTTPProxy", "HTTPPort", "http"))
        .or_else(|| pick("SOCKSEnable", "SOCKSProxy", "SOCKSPort", "socks5"))?;
    Some(SystemProxy { url, exceptions })
}

fn invalid(url: &str) -> AppError { app_err!("proxy.invalidUrl", "Địa chỉ proxy không hợp lệ: {url}", url = url) }

fn encode(part: &str) -> String {
    part.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/// `http://user:pass@host:port` with both parts percent-encoded.
pub fn with_credentials(url: &str, username: &str, password: Option<&str>) -> Result<String, AppError> {
    let url = url.trim();
    let (scheme, rest) = url.split_once("://").ok_or_else(|| invalid(url))?;
    if !["http", "https", "socks5", "socks5h"].contains(&scheme.to_ascii_lowercase().as_str()) || rest.is_empty() || rest.contains(char::is_whitespace) {
        return Err(invalid(url));
    }
    if username.is_empty() { return Ok(url.to_string()); }
    let auth = match password.filter(|p| !p.is_empty()) {
        Some(p) => format!("{}:{}", encode(username), encode(p)),
        None => encode(username),
    };
    Ok(format!("{scheme}://{auth}@{rest}"))
}

fn no_proxy_of(list: impl IntoIterator<Item = String>) -> String {
    let mut out: Vec<String> = Vec::new();
    for host in list.into_iter().map(|h| h.trim().to_string()).filter(|h| !h.is_empty()).chain(LOCAL.iter().map(|h| h.to_string())) {
        if !out.contains(&host) { out.push(host); }
    }
    out.join(",")
}

pub fn build(settings: &ProxySettings, password: Option<&str>, system: Option<SystemProxy>) -> Result<ProxyEnv, AppError> {
    let (url, exceptions) = match settings.mode {
        ProxyMode::Off => return Ok(ProxyEnv::off()),
        ProxyMode::System => match system { Some(s) => (s.url, s.exceptions), None => return Ok(ProxyEnv::off()) },
        ProxyMode::Manual => (with_credentials(&settings.url, &settings.username, password)?, settings.no_proxy.split(',').map(String::from).collect()),
    };
    let no_proxy = no_proxy_of(exceptions);
    let mut vars = Vec::new();
    for key in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"] { vars.push((key.to_string(), url.clone())); }
    if url.to_ascii_lowercase().starts_with("socks") {
        for key in ["ALL_PROXY", "all_proxy"] { vars.push((key.to_string(), url.clone())); }
    }
    for key in ["NO_PROXY", "no_proxy"] { vars.push((key.to_string(), no_proxy.clone())); }
    Ok(ProxyEnv { vars: settings.agents.iter().map(|a| (*a, vars.clone())).collect() })
}

const KEY: &str = "proxy";
const SECRET_ACCOUNT: &str = "proxy";
const SECRET_KEY: &str = "password";

const LIST_KEY: &str = "proxies";
/// The proxy saved before the list existed keeps its keychain item under this id.
const LEGACY_ID: &str = "default";

/// The keychain item of one entry's password.
fn secret_key(id: &str) -> String { if id == LEGACY_ID { SECRET_KEY.to_string() } else { format!("{SECRET_KEY}:{id}") } }

/// The saved proxies. The one proxy of older versions becomes the first entry.
pub fn load_list(store: &Store) -> Vec<ProxyEntry> {
    let saved: Option<Vec<ProxyEntry>> = store.setting(LIST_KEY).ok().flatten().and_then(|raw| serde_json::from_str(&raw).ok());
    if let Some(list) = saved { return list; }
    let old = load(store);
    if old.url.trim().is_empty() { return vec![]; }
    vec![ProxyEntry { id: LEGACY_ID.into(), name: host_of(&old.url), url: old.url, username: old.username, no_proxy: old.no_proxy, has_password: old.has_password, tested: None }]
}

/// "proxy.corp.local" from "http://user@proxy.corp.local:3128".
pub fn host_of(url: &str) -> String {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let rest = rest.rsplit_once('@').map_or(rest, |(_, r)| r);
    rest.split([':', '/']).next().unwrap_or(rest).to_string()
}

fn save_list(store: &Store, list: &[ProxyEntry]) -> Result<(), AppError> {
    let raw = serde_json::to_string(list).map_err(|e| app_err!("proxy.saveFailed", "Không lưu được proxy: {detail}", detail = e))?;
    store.set_setting(LIST_KEY, &raw).map_err(|e| app_err!("proxy.saveFailed", "Không lưu được proxy: {detail}", detail = e))
}

fn save_settings(store: &Store, settings: &ProxySettings) -> Result<(), AppError> {
    let raw = serde_json::to_string(settings).map_err(|e| app_err!("proxy.saveFailed", "Không lưu được proxy: {detail}", detail = e))?;
    store.set_setting(KEY, &raw).map_err(|e| app_err!("proxy.saveFailed", "Không lưu được proxy: {detail}", detail = e))
}

/// The settings that send every agent through `entry`.
fn settings_for(entry: &ProxyEntry, system_supported: bool) -> ProxySettings {
    ProxySettings { mode: ProxyMode::Manual, url: entry.url.clone(), username: entry.username.clone(), no_proxy: entry.no_proxy.clone(),
        agents: all_agents(), has_password: entry.has_password, system_supported, active: Some(entry.id.clone()),
        routes: AgentKind::ALL.iter().map(|a| (*a, entry.id.clone())).collect() }
}

/// Older settings name one proxy for a list of agents; that is one way per listed agent.
fn normalized(mut settings: ProxySettings) -> ProxySettings {
    if settings.mode == ProxyMode::Manual && settings.routes.is_empty() {
        if let Some(id) = settings.active.clone() { settings.routes = settings.agents.iter().map(|a| (*a, id.clone())).collect(); }
    }
    settings
}

pub fn load(store: &Store) -> ProxySettings {
    normalized(store.setting(KEY).ok().flatten().and_then(|raw| serde_json::from_str(&raw).ok()).unwrap_or_default())
}

/// The proxy the usual variables name (`get`: a variable's value), HTTPS first, with `NO_PROXY`.
pub fn env_proxy(get: impl Fn(&str) -> Option<String>) -> Option<SystemProxy> {
    let first = |keys: &[&str]| keys.iter().filter_map(|k| get(k)).map(|v| v.trim().to_string()).find(|v| !v.is_empty());
    let url = first(&["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"])?;
    let exceptions = first(&["NO_PROXY", "no_proxy"]).map(|list| list.split(',').map(|h| h.trim().to_string()).filter(|h| !h.is_empty()).collect()).unwrap_or_default();
    Some(SystemProxy { url, exceptions })
}

/// macOS: `scutil --proxy`. Elsewhere there is no one system setting to read, so the app's
/// own environment (what a desktop session or a shell exports) stands for it.
fn system_proxy() -> Option<SystemProxy> {
    if !cfg!(target_os = "macos") { return env_proxy(|k| std::env::var(k).ok()); }
    let out = crate::system::env::std_command("scutil").arg("--proxy").output().ok()?;
    parse_scutil(&String::from_utf8_lossy(&out.stdout))
}

fn system_supported_with(macos: bool, env: Option<SystemProxy>) -> bool { macos || env.is_some() }

fn system_supported() -> bool {
    system_supported_with(cfg!(target_os = "macos"), env_proxy(|k| std::env::var(k).ok()))
}

/// The proxy for the processes started now. A broken setting means no proxy, as when off.
pub fn current(store: &Store) -> ProxyEnv {
    let settings = load(store);
    if settings.mode == ProxyMode::Off { return ProxyEnv::off(); }
    if settings.mode == ProxyMode::Manual && !settings.routes.is_empty() {
        let list = load_list(store);
        let mut env = ProxyEnv::off();
        for (agent, id) in &settings.routes {
            let Some(entry) = list.iter().find(|e| &e.id == id) else { continue };
            let password = if entry.has_password { crate::accounts::secrets::get(SECRET_ACCOUNT, &secret_key(id)).ok().flatten() } else { None };
            let one = ProxySettings { agents: vec![*agent], ..settings_for(entry, false) };
            if let Ok(built) = build(&one, password.as_deref(), None) { env.vars.extend(built.vars); }
        }
        return env;
    }
    let key = settings.active.as_deref().map_or_else(|| SECRET_KEY.to_string(), secret_key);
    let password = if settings.has_password { crate::accounts::secrets::get(SECRET_ACCOUNT, &key).ok().flatten() } else { None };
    let system = if settings.mode == ProxyMode::System { system_proxy() } else { None };
    build(&settings, password.as_deref(), system).unwrap_or_default()
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GatewayModel { pub id: String, pub route: String }

fn route_of(id: &str) -> &'static str {
    match id.split_once('/').map(|(p, _)| p) {
        Some("anthropic") => "anthropic",
        Some("openrouter") => "openrouter",
        Some("deploy") => "deploy",
        _ => "kiro",
    }
}

/// `/v1/models` of a gateway, each model with its route (tg-gateway's prefixes).
pub fn parse_models(json: &str) -> Option<Vec<GatewayModel>> {
    let value: serde_json::Value = serde_json::from_str(json).ok()?;
    let data = value.get("data")?.as_array()?;
    Some(data.iter().filter_map(|m| m.get("id")?.as_str()).map(|id| GatewayModel { id: id.to_string(), route: route_of(id).to_string() }).collect())
}

#[tauri::command(async)]
pub fn get_proxy(store: tauri::State<'_, Store>) -> ProxySettings { ProxySettings { system_supported: system_supported(), ..load(&store) } }

/// Saves the proxy. `password`: `Some("")` removes the saved one, `None` keeps it.
#[tauri::command(async)]
pub fn save_proxy(store: tauri::State<'_, Store>, settings: ProxySettings, password: Option<String>) -> Result<ProxySettings, AppError> {
    let mut settings = settings;
    if settings.mode == ProxyMode::Manual { with_credentials(&settings.url, "", None)?; }
    match password.as_deref() {
        Some("") => { crate::accounts::secrets::delete(SECRET_ACCOUNT, SECRET_KEY); settings.has_password = false; }
        Some(p) => { crate::accounts::secrets::set(SECRET_ACCOUNT, SECRET_KEY, p)?; settings.has_password = true; }
        None => settings.has_password = load(&store).has_password,
    }
    let raw = serde_json::to_string(&settings).map_err(|e| app_err!("proxy.saveFailed", "Không lưu được proxy: {detail}", detail = e))?;
    store.set_setting(KEY, &raw).map_err(|e| app_err!("proxy.saveFailed", "Không lưu được proxy: {detail}", detail = e))?;
    Ok(ProxySettings { system_supported: system_supported(), ..settings })
}

#[tauri::command(async)]
pub fn list_proxies(store: tauri::State<'_, Store>) -> Vec<ProxyEntry> { load_list(&store) }

/// Adds or changes a saved proxy. `password`: `Some("")` removes it, `None` keeps it.
/// Changing the proxy in use changes what new processes get.
#[tauri::command(async)]
pub fn save_proxy_entry(store: tauri::State<'_, Store>, entry: ProxyEntry, password: Option<String>) -> Result<Vec<ProxyEntry>, AppError> {
    save_entry(&store, entry, password)
}

fn save_entry(store: &Store, entry: ProxyEntry, password: Option<String>) -> Result<Vec<ProxyEntry>, AppError> {
    let mut entry = entry;
    with_credentials(&entry.url, "", None)?;
    if entry.name.trim().is_empty() { entry.name = host_of(&entry.url); }
    let mut list = load_list(store);
    let old = list.iter().position(|e| !entry.id.is_empty() && e.id == entry.id);
    if old.is_none() { entry.id = uuid::Uuid::new_v4().simple().to_string(); }
    let previous = old.map(|i| list[i].clone());
    match password.as_deref() {
        Some("") => { crate::accounts::secrets::delete(SECRET_ACCOUNT, &secret_key(&entry.id)); entry.has_password = false; }
        Some(p) => { crate::accounts::secrets::set(SECRET_ACCOUNT, &secret_key(&entry.id), p)?; entry.has_password = true; }
        None => entry.has_password = previous.as_ref().is_some_and(|p| p.has_password),
    }
    if previous.as_ref().is_some_and(|p| p.url != entry.url || p.username != entry.username || password.is_some()) { entry.tested = None; }
    match old { Some(i) => list[i] = entry.clone(), None => list.push(entry.clone()) }
    save_list(store, &list)?;
    let settings = load(store);
    if settings.mode == ProxyMode::Manual && settings.routes.values().any(|r| *r == entry.id) {
        let supported = settings.system_supported;
        save_settings(store, &with_routes(settings, &list, supported))?;
    }
    Ok(list)
}

/// Removes a saved proxy; agents go direct if it was the one in use.
#[tauri::command(async)]
pub fn delete_proxy_entry(store: tauri::State<'_, Store>, id: String) -> Result<Vec<ProxyEntry>, AppError> {
    let mut list = load_list(&store);
    list.retain(|e| e.id != id);
    save_list(&store, &list)?;
    crate::accounts::secrets::delete(SECRET_ACCOUNT, &secret_key(&id));
    let mut settings = load(&store);
    if settings.mode == ProxyMode::Manual && settings.routes.values().any(|r| *r == id) {
        settings.routes.retain(|_, r| *r != id);
        save_settings(&store, &with_routes(settings, &list, system_supported()))?;
    }
    Ok(list)
}

/// Sends every agent through a saved proxy, or straight out with `None`.
#[tauri::command(async)]
pub fn use_proxy(store: tauri::State<'_, Store>, id: Option<String>) -> Result<ProxySettings, AppError> {
    let supported = system_supported();
    let settings = match id {
        None => ProxySettings { mode: ProxyMode::Off, ..load(&store) },
        Some(id) => {
            let entry = load_list(&store).into_iter().find(|e| e.id == id).ok_or_else(|| app_err!("proxy.notFound", "Không tìm thấy proxy."))?;
            settings_for(&entry, supported)
        }
    };
    save_settings(&store, &settings)?;
    Ok(ProxySettings { system_supported: supported, ..settings })
}

/// Manual mode over `settings.routes`, Off when every agent goes direct. `active`, `url` and
/// `agents` follow the first route so older readers still see one.
fn with_routes(settings: ProxySettings, list: &[ProxyEntry], system_supported: bool) -> ProxySettings {
    let mut routes = settings.routes.clone();
    routes.retain(|_, id| list.iter().any(|e| &e.id == id));
    let Some(first) = routes.values().next().and_then(|id| list.iter().find(|e| &e.id == id)) else {
        return ProxySettings { mode: ProxyMode::Off, active: None, url: String::new(), username: String::new(), has_password: false, routes, system_supported, ..settings };
    };
    ProxySettings { agents: routes.keys().copied().collect(), ..settings_for(first, system_supported) }.with(routes)
}

impl ProxySettings {
    fn with(mut self, routes: BTreeMap<AgentKind, String>) -> Self { self.routes = routes; self }
}

/// Sends one agent through a saved proxy, or straight out with `None`; the others keep theirs.
#[tauri::command(async)]
pub fn use_proxy_for(store: tauri::State<'_, Store>, agent: AgentKind, id: Option<String>) -> Result<ProxySettings, AppError> {
    route_agent(&store, agent, id)
}

fn route_agent(store: &Store, agent: AgentKind, id: Option<String>) -> Result<ProxySettings, AppError> {
    let list = load_list(store);
    let mut settings = load(store);
    if settings.mode != ProxyMode::Manual { settings.routes.clear(); }
    match id {
        Some(id) => {
            if !list.iter().any(|e| e.id == id) { return Err(app_err!("proxy.notFound", "Không tìm thấy proxy.")); }
            settings.routes.insert(agent, id);
        }
        None => { settings.routes.remove(&agent); }
    }
    let settings = with_routes(settings, &list, system_supported());
    save_settings(store, &settings)?;
    Ok(settings)
}

/// Reaches api.anthropic.com through one saved proxy and keeps the result on the entry.
#[tauri::command]
pub async fn test_proxy_entry(store: tauri::State<'_, Store>, id: String) -> Result<ConnTest, AppError> {
    let entry = load_list(&store).into_iter().find(|e| e.id == id).ok_or_else(|| app_err!("proxy.notFound", "Không tìm thấy proxy."))?;
    let password = if entry.has_password { crate::accounts::secrets::get(SECRET_ACCOUNT, &secret_key(&entry.id))? } else { None };
    let env = build(&settings_for(&entry, false), password.as_deref(), None)?.for_agent(AgentKind::Claude);
    let result = curl("https://api.anthropic.com/v1/models", &[], &env).await;
    let ok = matches!(&result, Ok((status, _, _)) if *status != 407 && *status < 500);
    let mut list = load_list(&store);
    if let Some(e) = list.iter_mut().find(|e| e.id == id) { e.tested = Some(ok); }
    let _ = save_list(&store, &list);
    let (status, ms, _) = result?;
    Ok(ConnTest { ok, status, ms })
}

/// One request with `curl`, headers in a private config file (never on the command line).
/// Returns the HTTP status (0: no answer), the time and the body.
async fn curl(url: &str, headers: &[String], env: &[(String, String)]) -> Result<(u16, u64, String), AppError> {
    let failed = |d: String| app_err!("proxy.testFailed", "Không kiểm tra được kết nối: {detail}", detail = d);
    let dir = std::env::temp_dir();
    let path = dir.join(format!("tg-curl-{}.conf", uuid::Uuid::new_v4()));
    let config: String = headers.iter().map(|h| format!("header = \"{}\"\n", h.replace('\\', "\\\\").replace('"', "\\\""))).collect();
    {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&path).map_err(|e| failed(e.to_string()))?;
        std::io::Write::write_all(&mut file, config.as_bytes()).map_err(|e| failed(e.to_string()))?;
    }
    let started = std::time::Instant::now();
    let output = crate::system::env::command("curl")
        .args(crate::system::env::curl_tls_args())
        .args(["-sS", "--max-time", "10", "-w", "\n%{http_code}", "-K"]).arg(&path).arg(url)
        .env("PATH", crate::system::env::login_path()).envs(env.iter().map(|(k, v)| (k, v)))
        .stdin(std::process::Stdio::null()).kill_on_drop(true).output().await;
    let _ = std::fs::remove_file(&path);
    let output = output.map_err(|e| failed(e.to_string()))?;
    let ms = started.elapsed().as_millis() as u64;
    let text = String::from_utf8_lossy(&output.stdout).into_owned();
    let (body, code) = text.rsplit_once('\n').unwrap_or(("", text.as_str()));
    let status = code.trim().parse().unwrap_or(0);
    if status == 0 {
        let why = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(failed(if why.is_empty() { "không có phản hồi".into() } else { why }));
    }
    Ok((status, ms, body.to_string()))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnTest { pub ok: bool, pub status: u16, pub ms: u64 }

/// Where an account's requests go and the headers that prove who it is, for a check that
/// sends no prompt.
fn endpoint(store: &Store, agent: AgentKind, account: &str) -> Result<(String, Vec<String>), AppError> {
    use crate::accounts::{secrets, AccountKind};
    let state = crate::accounts::load(store);
    let default = match agent {
        AgentKind::Codex => "https://api.openai.com/v1/models",
        AgentKind::Kiro => "https://q.us-east-1.amazonaws.com",
        AgentKind::Gemini => "https://generativelanguage.googleapis.com",
        AgentKind::Claude => "https://api.anthropic.com/v1/models",
    };
    // Claude's gateway route, unless the account is a gateway or has its own.
    let own = state.find(account).filter(|a| a.agent == agent);
    let own_way = own.is_some_and(|a| a.kind == AccountKind::Gateway || a.via_gateway.as_ref().is_some_and(|v| v.enabled));
    let route = if agent == AgentKind::Claude && !own_way { state.gateway_route() } else { None };
    let Some(acc) = route.or(own) else { return Ok((default.into(), vec![])) };
    let item = |key: &str| -> Result<Option<String>, AppError> {
        match acc.items.iter().find(|i| i.key == key) {
            Some(i) if i.secret => secrets::get(&acc.id, key),
            Some(i) => Ok(i.value.clone()),
            None => Ok(None),
        }
    };
    if let Some(via) = acc.via_gateway.as_ref().filter(|v| v.enabled && acc.kind == AccountKind::Subscription) {
        let token = secrets::get(&acc.id, crate::accounts::CC_TOKEN)?.unwrap_or_default();
        return Ok((format!("{}/v1/models", via.url.trim_end_matches('/')), vec![format!("X-Proxy-Token: {token}")]));
    }
    if let Some(base) = item("ANTHROPIC_BASE_URL")? {
        let mut headers = Vec::new();
        if let Some(t) = item("ANTHROPIC_AUTH_TOKEN")? { headers.push(format!("Authorization: Bearer {t}")); }
        if let Some(k) = item("ANTHROPIC_API_KEY")? { headers.push(format!("x-api-key: {k}")); }
        return Ok((format!("{}/v1/models", base.trim_end_matches('/')), headers));
    }
    Ok((default.into(), vec![]))
}

/// Reaches the account's API through the proxy. Any answer but 407 or 5xx counts as reachable:
/// without a key the API still answers 401.
#[tauri::command]
pub async fn test_connection(store: tauri::State<'_, Store>, agent: AgentKind, account: Option<String>) -> Result<ConnTest, AppError> {
    let (url, headers, env) = {
        let account = account.unwrap_or_else(|| crate::accounts::load(&store).active_of(agent).to_string());
        let (url, headers) = endpoint(&store, agent, &account)?;
        (url, headers, current(&store).for_agent(agent))
    };
    let (status, ms, _) = curl(&url, &headers, &env).await?;
    Ok(ConnTest { ok: status != 407 && status < 500, status, ms })
}

/// The models a gateway offers. `key`: one just typed; otherwise the saved account's.
#[tauri::command]
pub async fn gateway_models(store: tauri::State<'_, Store>, url: String, key: Option<String>, account: Option<String>) -> Result<Vec<GatewayModel>, AppError> {
    let (headers, env) = {
        let saved = match (&key, &account) {
            (None, Some(id)) => crate::accounts::secrets::get(id, "ANTHROPIC_AUTH_TOKEN")?,
            _ => None,
        };
        let token = key.or(saved).filter(|k| !k.is_empty());
        (token.map(|t| vec![format!("Authorization: Bearer {t}")]).unwrap_or_default(), current(&store).for_agent(AgentKind::Claude))
    };
    let (status, _, body) = curl(&format!("{}/v1/models", url.trim().trim_end_matches('/')), &headers, &env).await?;
    models_of(status, &body)
}

/// The models of a gateway's answer, or why there are none.
fn models_of(status: u16, body: &str) -> Result<Vec<GatewayModel>, AppError> {
    if status != 200 { return Err(app_err!("proxy.gatewayFailed", "Gateway trả mã {status}.", status = status)); }
    parse_models(body).ok_or_else(|| app_err!("proxy.gatewayNotJson", "Gateway trả lời nhưng không phải JSON danh sách model. Kiểm tra lại địa chỉ gateway."))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manual(url: &str) -> ProxySettings { ProxySettings { mode: ProxyMode::Manual, url: url.into(), ..Default::default() } }
    fn var<'a>(env: &'a [(String, String)], key: &str) -> Option<&'a str> { env.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str()) }

    #[test]
    fn saved_proxies_keep_their_own_password_and_follow_the_one_in_use() {
        let store = Store::open_in_memory().unwrap();
        save_settings(&store, &manual("http://old.example:3128")).unwrap();
        let list = load_list(&store);
        assert_eq!((list[0].id.as_str(), list[0].name.as_str()), (LEGACY_ID, "old.example"), "proxy cũ thành mục đầu");
        let e = ProxyEntry { id: String::new(), name: String::new(), url: "socks5://127.0.0.1:1080".into(), username: "an".into(), no_proxy: String::new(), has_password: false, tested: None };
        let list = save_entry(&store, e, Some("pw".into())).unwrap();
        let added = list.last().unwrap().clone();
        assert!(added.has_password && !added.id.is_empty() && added.name == "127.0.0.1");
        assert_eq!(crate::accounts::secrets::get(SECRET_ACCOUNT, &secret_key(&added.id)).unwrap().as_deref(), Some("pw"));
        save_settings(&store, &settings_for(&added, false)).unwrap();
        let env = current(&store).for_agent(AgentKind::Codex);
        assert_eq!(var(&env, "ALL_PROXY"), Some("socks5://an:pw@127.0.0.1:1080"));
        let moved = ProxyEntry { url: "socks5://127.0.0.1:1081".into(), ..added.clone() };
        save_entry(&store, moved, None).unwrap();
        assert_eq!(load(&store).url, "socks5://127.0.0.1:1081", "sửa mục đang dùng thì đổi luôn");
        assert!(save_entry(&store, ProxyEntry { url: "proxy:1".into(), ..added }, None).is_err());
    }

    /// Claude through one proxy, Codex through another, Kiro direct.
    #[test]
    fn each_agent_takes_its_own_way() {
        let store = Store::open_in_memory().unwrap();
        let entry = |url: &str| ProxyEntry { id: String::new(), name: String::new(), url: url.into(), username: String::new(), no_proxy: String::new(), has_password: false, tested: None };
        save_entry(&store, entry("http://office:3128"), None).unwrap();
        let list = save_entry(&store, entry("socks5://home:1080"), None).unwrap();
        let (office, home) = (list[0].id.clone(), list[1].id.clone());
        route_agent(&store, AgentKind::Claude, Some(office.clone())).unwrap();
        let s = route_agent(&store, AgentKind::Codex, Some(home.clone())).unwrap();
        assert_eq!(s.mode, ProxyMode::Manual);
        let env = current(&store);
        assert_eq!(var(&env.for_agent(AgentKind::Claude), "HTTPS_PROXY"), Some("http://office:3128"));
        assert_eq!(var(&env.for_agent(AgentKind::Codex), "ALL_PROXY"), Some("socks5://home:1080"));
        assert!(env.for_agent(AgentKind::Kiro).is_empty(), "agent chưa chọn thì đi thẳng");
        assert!(route_agent(&store, AgentKind::Kiro, Some("nope".into())).is_err());
        route_agent(&store, AgentKind::Claude, None).unwrap();
        assert!(current(&store).for_agent(AgentKind::Claude).is_empty());
        let s = route_agent(&store, AgentKind::Codex, None).unwrap();
        assert_eq!(s.mode, ProxyMode::Off, "không agent nào qua proxy thì tắt");
    }

    /// Settings of older versions: one proxy for a list of agents.
    #[test]
    fn one_proxy_for_listed_agents_becomes_their_ways() {
        let s = normalized(ProxySettings { mode: ProxyMode::Manual, active: Some("x".into()), agents: vec![AgentKind::Codex], ..Default::default() });
        assert_eq!(s.routes.into_iter().collect::<Vec<_>>(), [(AgentKind::Codex, "x".to_string())]);
    }

    #[test]
    fn host_is_read_from_proxy_url() {
        assert_eq!(host_of("http://gioi@proxy.corp.local:3128"), "proxy.corp.local");
        assert_eq!(host_of("socks5://127.0.0.1:1080/"), "127.0.0.1");
    }

    #[test]
    fn proxy_env_keeps_localhost_direct() {
        let mut s = manual("http://proxy.example:3128");
        s.no_proxy = "*.corp.example, localhost".into();
        let env = build(&s, None, None).unwrap().for_agent(AgentKind::Claude);
        assert_eq!(var(&env, "HTTPS_PROXY"), Some("http://proxy.example:3128"));
        assert_eq!(var(&env, "HTTP_PROXY"), Some("http://proxy.example:3128"));
        assert_eq!(var(&env, "NO_PROXY"), Some("*.corp.example,localhost,127.0.0.1,::1"));
        assert_eq!(var(&env, "no_proxy"), var(&env, "NO_PROXY"));
        assert!(build(&ProxySettings::default(), None, None).unwrap().for_agent(AgentKind::Claude).is_empty());
    }

    #[test]
    fn proxy_password_is_encoded_in_url() {
        let mut s = manual("http://proxy.example:3128");
        s.username = "an.nguyen".into();
        let env = build(&s, Some("p@ss:1"), None).unwrap().for_agent(AgentKind::Codex);
        assert_eq!(var(&env, "HTTPS_PROXY"), Some("http://an.nguyen:p%40ss%3A1@proxy.example:3128"));
        assert_eq!(build(&manual("ftp://x"), None, None).unwrap_err().code, "proxy.invalidUrl");
        assert_eq!(build(&manual("proxy.example:3128"), None, None).unwrap_err().code, "proxy.invalidUrl");
    }

    #[test]
    fn proxy_only_for_chosen_agents() {
        let mut s = manual("http://p:1");
        s.agents = vec![AgentKind::Kiro];
        let env = build(&s, None, None).unwrap();
        assert!(env.for_agent(AgentKind::Claude).is_empty());
        assert!(!env.for_agent(AgentKind::Kiro).is_empty());
    }

    #[test]
    fn socks_sets_all_proxy() {
        let env = build(&manual("socks5://127.0.0.1:1080"), None, None).unwrap().for_agent(AgentKind::Claude);
        assert_eq!(var(&env, "ALL_PROXY"), Some("socks5://127.0.0.1:1080"));
        assert_eq!(var(&env, "HTTPS_PROXY"), Some("socks5://127.0.0.1:1080"));
        assert_eq!(var(&build(&manual("http://p:1"), None, None).unwrap().for_agent(AgentKind::Claude), "ALL_PROXY"), None);
    }

    #[test]
    fn scutil_output_is_parsed() {
        let text = "<dictionary> {\n  ExceptionsList : <array> {\n    0 : *.local\n    1 : 169.254/16\n  }\n  HTTPEnable : 0\n  HTTPSEnable : 1\n  HTTPSPort : 8080\n  HTTPSProxy : 10.0.0.5\n}\n";
        assert_eq!(parse_scutil(text), Some(SystemProxy { url: "http://10.0.0.5:8080".into(), exceptions: vec!["*.local".into(), "169.254/16".into()] }));
        assert_eq!(parse_scutil("<dictionary> {\n  HTTPSEnable : 0\n}\n"), None);
        let system = parse_scutil(text);
        let s = ProxySettings { mode: ProxyMode::System, ..Default::default() };
        let env = build(&s, None, system).unwrap().for_agent(AgentKind::Claude);
        assert_eq!(var(&env, "HTTPS_PROXY"), Some("http://10.0.0.5:8080"));
        assert_eq!(var(&env, "NO_PROXY"), Some("*.local,169.254/16,localhost,127.0.0.1,::1"));
        assert!(build(&s, None, None).unwrap().for_agent(AgentKind::Claude).is_empty());
    }

    /// Review: outside macOS, System mode reads the usual variables instead of doing nothing.
    #[test]
    fn env_proxy_is_read_from_standard_variables() {
        let vars = |pairs: &'static [(&'static str, &'static str)]| move |k: &str| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string());
        assert_eq!(env_proxy(vars(&[])), None);
        assert_eq!(env_proxy(vars(&[("HTTPS_PROXY", "  ")])), None);
        assert_eq!(env_proxy(vars(&[("http_proxy", "http://h:8080"), ("no_proxy", "a.example, .corp")])),
            Some(SystemProxy { url: "http://h:8080".into(), exceptions: vec!["a.example".into(), ".corp".into()] }));
        assert_eq!(env_proxy(vars(&[("HTTP_PROXY", "http://h:1"), ("HTTPS_PROXY", "http://s:2")])).unwrap().url, "http://s:2");
        assert_eq!(env_proxy(vars(&[("ALL_PROXY", "socks5://s:1080")])).unwrap().url, "socks5://s:1080");
        assert!(system_supported_with(true, None), "macOS đọc proxy của hệ thống");
        assert!(!system_supported_with(false, None));
        assert!(system_supported_with(false, env_proxy(vars(&[("HTTPS_PROXY", "http://s:2")]))));
        let s: ProxySettings = serde_json::from_str(r#"{"mode":"system"}"#).unwrap();
        assert!(!s.system_supported, "trường cũ thiếu thì mặc định false");
        assert!(serde_json::to_value(&s).unwrap().get("systemSupported").is_some());
    }

    /// Review: a 200 that is not a model list says so instead of "Gateway trả mã ?.".
    #[test]
    fn gateway_reply_that_is_not_json_is_named() {
        assert_eq!(models_of(200, "<html>login</html>").unwrap_err().code, "proxy.gatewayNotJson");
        assert_eq!(models_of(401, "{}").unwrap_err().code, "proxy.gatewayFailed");
        assert_eq!(models_of(200, r#"{"data":[{"id":"deploy/m"}]}"#).unwrap().len(), 1);
    }

    #[test]
    fn gateway_models_are_grouped_by_prefix() {
        let models = parse_models(r#"{"data":[{"id":"claude-sonnet-4.5"},{"id":"anthropic/claude-opus-5-5"},{"id":"openrouter/deepseek/x"},{"id":"deploy/m"}]}"#).unwrap();
        let routes: Vec<(&str, &str)> = models.iter().map(|m| (m.id.as_str(), m.route.as_str())).collect();
        assert_eq!(routes, [("claude-sonnet-4.5", "kiro"), ("anthropic/claude-opus-5-5", "anthropic"), ("openrouter/deepseek/x", "openrouter"), ("deploy/m", "deploy")]);
        assert_eq!(parse_models("<html>"), None);
    }
}
