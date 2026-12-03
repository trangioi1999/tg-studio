//! MCP server registry. Servers enabled for an agent are handed to every session it
//! starts (ACP `session/new`, Claude `--mcp-config`), so nothing is written
//! into the agents' own config files.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tauri::State;

use crate::{agents::adapters::AgentKind, store::Store};
use crate::AppError;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NameValue {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    pub id: String,
    /// What agents see; letters, digits, `-` and `_`.
    pub name: String,
    /// "stdio" or "http".
    pub transport: String,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: Vec<NameValue>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub headers: Vec<NameValue>,
    /// Agents that get this server.
    #[serde(default)]
    pub agents: Vec<AgentKind>,
    /// Off keeps the server and its agents but hands it to no session.
    #[serde(default = "on")]
    pub enabled: bool,
    /// Project roots it is for; empty: every project.
    #[serde(default)]
    pub projects: Vec<String>,
    /// The last Test connection.
    #[serde(default)]
    pub tested: Option<McpTest>,
}

fn on() -> bool { true }

impl Default for McpServer {
    fn default() -> Self {
        Self { id: String::new(), name: String::new(), transport: "stdio".into(), command: None, args: vec![], env: vec![], url: None, headers: vec![],
            agents: vec![], enabled: true, projects: vec![], tested: None }
    }
}

/// What Test connection found: the tools the server lists, or why it could not be reached.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTest {
    pub ok: bool,
    #[serde(default)]
    pub tools: Vec<String>,
    #[serde(default)]
    pub error: Option<String>,
    pub at: i64,
}

impl McpServer {
    /// On, and for this folder's project (a folder inside one of `projects`).
    pub fn applies(&self, dir: &std::path::Path) -> bool {
        self.enabled && (self.projects.is_empty() || self.projects.iter().any(|p| dir.starts_with(p)))
    }
}

pub fn validate(s: &McpServer, others: &[McpServer]) -> Result<(), AppError> {
    if s.name.is_empty() || !s.name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(app_err!("integrations.mcpBadName", "Tên server chỉ gồm chữ, số, - và _."));
    }
    if others.iter().any(|o| o.id != s.id && o.name == s.name) {
        return Err(app_err!("integrations.mcpDuplicate", "Đã có server tên {name}.", name = &s.name));
    }
    match s.transport.as_str() {
        "stdio" if s.command.as_deref().is_some_and(|c| !c.trim().is_empty()) => {}
        "stdio" => return Err(app_err!("integrations.mcpStdioCommand", "Server stdio cần lệnh chạy.")),
        "http" if s.url.as_deref().is_some_and(|u| u.starts_with("http://") || u.starts_with("https://")) => {}
        "http" => return Err(app_err!("integrations.mcpHttpUrl", "Server http cần URL bắt đầu bằng http:// hoặc https://.")),
        _ => return Err(app_err!("integrations.mcpTransport", "Kiểu kết nối phải là stdio hoặc http.")),
    }
    if s.env.iter().chain(&s.headers).any(|p| p.name.trim().is_empty() || p.name.contains('=')) {
        return Err(app_err!("integrations.mcpBadVarName", "Tên biến môi trường / header không hợp lệ."));
    }
    Ok(())
}

/// Servers for one agent's ACP session. HTTP needs the agent to say it supports it in
/// `initialize`; the names of skipped servers are returned so the user can be told.
pub fn for_acp(servers: &[McpServer], agent: AgentKind, init: &Value) -> (Value, Vec<String>) {
    let http_ok = init["agentCapabilities"]["mcpCapabilities"]["http"].as_bool() == Some(true);
    let pairs = |list: &[NameValue]| list.iter().map(|p| json!({"name": p.name, "value": p.value})).collect::<Vec<_>>();
    let mut skipped = Vec::new();
    let mut out = Vec::new();
    for s in servers.iter().filter(|s| s.enabled && s.agents.contains(&agent)) {
        match s.transport.as_str() {
            "stdio" => out.push(json!({"name": s.name, "command": s.command, "args": s.args, "env": pairs(&s.env)})),
            "http" if http_ok => out.push(json!({"type": "http", "name": s.name, "url": s.url, "headers": pairs(&s.headers)})),
            _ => skipped.push(s.name.clone()),
        }
    }
    (Value::Array(out), skipped)
}

/// `--mcp-config` JSON for Claude Code headless runs, or None when nothing is enabled.
pub fn claude_config(servers: &[McpServer]) -> Option<String> {
    let map = |list: &[NameValue]| list.iter().map(|p| (p.name.clone(), Value::String(p.value.clone()))).collect::<Map<_, _>>();
    let entries: Map<String, Value> = servers.iter().filter(|s| s.enabled && s.agents.contains(&AgentKind::Claude)).map(|s| {
        let v = if s.transport == "http" {
            json!({"type": "http", "url": s.url, "headers": map(&s.headers)})
        } else {
            json!({"command": s.command, "args": s.args, "env": map(&s.env)})
        };
        (s.name.clone(), v)
    }).collect();
    (!entries.is_empty()).then(|| json!({"mcpServers": entries}).to_string())
}

/// The `--mcp-config` of a Claude run (headless or task), as a file readable only by this user and
/// removed when dropped: the JSON holds tokens and headers, and every user on the machine
/// can read a process's arguments. Keep it alive until the process exits.
pub struct ConfigFile(std::path::PathBuf);
impl ConfigFile {
    pub fn write(servers: &[McpServer], dir: &std::path::Path) -> Result<Option<Self>, AppError> {
        let Some(config) = claude_config(servers) else { return Ok(None) };
        let path = dir.join(format!("tg-mcp-{}.json", uuid::Uuid::new_v4()));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let file = Self(path);
        let failed = |e: std::io::Error| app_err!("integrations.mcpConfigWriteFailed", "Không ghi được cấu hình MCP: {detail}", detail = e);
        let mut handle = options.open(&file.0).map_err(failed)?;
        std::io::Write::write_all(&mut handle, config.as_bytes()).map_err(failed)?;
        Ok(Some(file))
    }
    pub fn arg(&self) -> String { self.0.to_string_lossy().into_owned() }
    pub fn path(&self) -> &std::path::Path { &self.0 }
}
impl Drop for ConfigFile {
    fn drop(&mut self) { let _ = std::fs::remove_file(&self.0); }
}

/// Keychain account of server secrets: env and header values never go in SQLite.
const SECRET_ACCOUNT: &str = "mcp";
fn secret_key(id: &str, kind: &str, name: &str) -> String { format!("{id}/{kind}:{name}") }

/// Each value of `env` and `headers`, in the Keychain under the server and its name.
fn pairs_mut(s: &mut McpServer) -> impl Iterator<Item = (&'static str, &mut NameValue)> {
    s.env.iter_mut().map(|p| ("env", p)).chain(s.headers.iter_mut().map(|p| ("header", p)))
}

/// Moves the values to the Keychain and returns the record to store, values blank.
fn stash(server: &McpServer) -> Result<McpServer, AppError> {
    let mut stored = server.clone();
    let id = server.id.clone();
    for (kind, p) in pairs_mut(&mut stored) {
        let key = secret_key(&id, kind, &p.name);
        if p.value.is_empty() { crate::accounts::secrets::delete(SECRET_ACCOUNT, &key); } else { crate::accounts::secrets::set(SECRET_ACCOUNT, &key, &p.value)?; }
        p.value.clear();
    }
    Ok(stored)
}

/// Fills blank values from the Keychain (a value still in SQLite is from before it moved).
fn reveal(mut s: McpServer) -> McpServer {
    let id = s.id.clone();
    for (kind, p) in pairs_mut(&mut s) {
        if p.value.is_empty() { p.value = crate::accounts::secrets::get(SECRET_ACCOUNT, &secret_key(&id, kind, &p.name)).ok().flatten().unwrap_or_default(); }
    }
    s
}

fn raw_servers(store: &Store) -> Vec<McpServer> {
    store.mcp_servers().unwrap_or_default().into_iter().filter_map(|raw| serde_json::from_str(&raw).ok()).collect()
}

fn write(store: &Store, server: &McpServer) -> Result<(), AppError> {
    let stored = stash(server)?;
    let raw = serde_json::to_string(&stored).map_err(|e| app_err!("integrations.mcpEncodeFailed", "Không mã hoá được server: {detail}", detail = e))?;
    store.save_mcp_server(&server.id, &raw).map_err(|e| app_err!("integrations.mcpSaveFailed", "Không lưu được server: {detail}", detail = e))
}

/// Every server with its secrets, as the editor and the sessions need them.
pub fn load(store: &Store) -> Vec<McpServer> {
    raw_servers(store).into_iter().map(reveal).collect()
}

/// The servers a session in `dir` gets: on, and for that project.
pub fn load_for(store: &Store, dir: &std::path::Path) -> Vec<McpServer> {
    raw_servers(store).into_iter().filter(|s| s.applies(dir)).map(reveal).collect()
}

#[tauri::command(async)]
pub fn list_mcp_servers(store: State<'_, Store>) -> Vec<McpServer> {
    let raw = raw_servers(&store);
    // Values saved before they moved to the Keychain move now.
    for s in raw.iter().filter(|s| s.env.iter().chain(&s.headers).any(|p| !p.value.is_empty())) {
        let _ = write(&store, s);
    }
    raw.into_iter().map(reveal).collect()
}

#[tauri::command(async)]
pub fn save_mcp_server(store: State<'_, Store>, server: McpServer) -> Result<McpServer, AppError> {
    let mut server = server;
    if server.id.trim().is_empty() { server.id = uuid::Uuid::new_v4().to_string(); }
    let all = load(&store);
    validate(&server, &all)?;
    // A renamed variable leaves its old secret behind otherwise.
    if let Some(old) = all.iter().find(|o| o.id == server.id) {
        forget_removed(old, &server);
        // The last test stays with the server unless how it is reached changed.
        if server.tested.is_none() && same_target(old, &server) { server.tested = old.tested.clone(); }
    }
    write(&store, &server)?;
    Ok(server)
}

fn same_target(a: &McpServer, b: &McpServer) -> bool {
    a.transport == b.transport && a.command == b.command && a.args == b.args && a.url == b.url && a.env == b.env && a.headers == b.headers
}

fn forget_removed(old: &McpServer, new: &McpServer) {
    let keep = |kind: &str, name: &str| match kind { "env" => new.env.iter().any(|p| p.name == name), _ => new.headers.iter().any(|p| p.name == name) };
    for (kind, p) in old.env.iter().map(|p| ("env", p)).chain(old.headers.iter().map(|p| ("header", p))) {
        if !keep(kind, &p.name) { crate::accounts::secrets::delete(SECRET_ACCOUNT, &secret_key(&old.id, kind, &p.name)); }
    }
}

#[tauri::command(async)]
pub fn delete_mcp_server(store: State<'_, Store>, id: String) -> Result<(), AppError> {
    if let Some(old) = raw_servers(&store).into_iter().find(|s| s.id == id) {
        forget_removed(&old, &McpServer::default());
    }
    store.delete_mcp_server(&id).map_err(|e| app_err!("integrations.mcpDeleteFailed", "Không xóa được server: {detail}", detail = e))
}

/// Starts the server (or calls its URL), asks for its tools, and keeps the result on it.
#[tauri::command(async)]
pub async fn test_mcp_server(store: State<'_, Store>, id: String) -> Result<McpServer, AppError> {
    let Some(mut server) = load(&store).into_iter().find(|s| s.id == id) else {
        return Err(app_err!("integrations.mcpNotFound", "Không tìm thấy server."));
    };
    let at = chrono_now();
    server.tested = Some(match super::mcp_probe::tools(&server).await {
        Ok(tools) => McpTest { ok: true, tools, error: None, at },
        Err(e) => McpTest { ok: false, tools: vec![], error: Some(e), at },
    });
    write(&store, &server)?;
    Ok(server)
}

fn chrono_now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stdio(name: &str, agents: Vec<AgentKind>) -> McpServer {
        McpServer { id: name.into(), name: name.into(), transport: "stdio".into(), command: Some("npx".into()), args: vec!["-y".into(), "srv".into()],
            env: vec![NameValue { name: "TOKEN".into(), value: "s3cr3t".into() }], url: None, headers: vec![], agents, ..Default::default() }
    }
    fn http(name: &str) -> McpServer {
        McpServer { id: name.into(), name: name.into(), transport: "http".into(), command: None, args: vec![], env: vec![],
            url: Some("https://mcp.example/x".into()), headers: vec![NameValue { name: "Authorization".into(), value: "Bearer t".into() }], agents: vec![AgentKind::Claude, AgentKind::Codex], ..Default::default() }
    }

    #[test]
    fn validation_rejects_bad_servers() {
        assert!(validate(&stdio("docs", vec![]), &[]).is_ok());
        assert!(validate(&http("web"), &[]).is_ok());
        assert!(validate(&stdio("bad name", vec![]), &[]).is_err());
        assert!(validate(&McpServer { command: None, ..stdio("x", vec![]) }, &[]).is_err());
        assert!(validate(&McpServer { url: Some("ftp://x".into()), ..http("y") }, &[]).is_err());
        assert!(validate(&McpServer { transport: "sse".into(), ..http("y") }, &[]).is_err());
        assert!(validate(&McpServer { id: "other".into(), ..stdio("docs", vec![]) }, &[stdio("docs", vec![])]).unwrap_err().code == "integrations.mcpDuplicate");
        assert!(validate(&McpServer { env: vec![NameValue { name: "A=B".into(), value: "".into() }], ..stdio("z", vec![]) }, &[]).is_err());
    }

    #[test]
    fn acp_session_gets_enabled_servers_and_http_only_when_supported() {
        let servers = vec![stdio("docs", vec![AgentKind::Codex]), stdio("claude-only", vec![AgentKind::Claude]), http("web")];
        let (value, skipped) = for_acp(&servers, AgentKind::Codex, &json!({"agentCapabilities": {}}));
        assert_eq!(value, json!([{"name":"docs","command":"npx","args":["-y","srv"],"env":[{"name":"TOKEN","value":"s3cr3t"}]}]));
        assert_eq!(skipped, vec!["web"]);
        let (value, skipped) = for_acp(&servers, AgentKind::Claude, &json!({"agentCapabilities": {"mcpCapabilities": {"http": true}}}));
        assert_eq!(value[1], json!({"type":"http","name":"web","url":"https://mcp.example/x","headers":[{"name":"Authorization","value":"Bearer t"}]}));
        assert!(skipped.is_empty());
        assert_eq!(for_acp(&servers, AgentKind::Gemini, &json!({})).0, json!([]));
    }

    /// Any user on the machine can read a process's arguments (`ps auxww`), so the
    /// secrets go in a file only this user can read, gone when the run ends.
    #[test]
    fn claude_config_goes_in_a_private_file_removed_after_the_run() {
        let dir = std::env::temp_dir().join(format!("tg-mcp-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(ConfigFile::write(&[stdio("docs", vec![AgentKind::Codex])], &dir).unwrap().is_none());
        let servers = [stdio("docs", vec![AgentKind::Claude])];
        let file = ConfigFile::write(&servers, &dir).unwrap().unwrap();
        let path = std::path::PathBuf::from(file.arg());
        assert!(path.starts_with(&dir) && !file.arg().contains("s3cr3t"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), claude_config(&servers).unwrap());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        drop(file);
        assert!(!path.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn off_and_other_project_servers_reach_no_session() {
        let on = McpServer { enabled: true, ..stdio("docs", vec![AgentKind::Claude]) };
        let off = McpServer { enabled: false, ..stdio("off", vec![AgentKind::Claude]) };
        let scoped = McpServer { enabled: true, projects: vec!["/work/a".into()], ..stdio("a-only", vec![AgentKind::Claude]) };
        let all = [on.clone(), off.clone(), scoped.clone()];
        let (value, _) = for_acp(&all, AgentKind::Claude, &json!({}));
        assert_eq!(value.as_array().unwrap().len(), 2, "off is skipped");
        assert!(!claude_config(&[off.clone()]).is_some());
        assert!(scoped.applies(std::path::Path::new("/work/a/.tg/wt")));
        assert!(!scoped.applies(std::path::Path::new("/work/b")));
        assert!(on.applies(std::path::Path::new("/anywhere")) && !off.applies(std::path::Path::new("/anywhere")));
        let old: McpServer = serde_json::from_str(r#"{"id":"1","name":"x","transport":"stdio","command":"c"}"#).unwrap();
        assert!(old.enabled && old.projects.is_empty() && old.tested.is_none());
    }

    #[test]
    fn secrets_go_to_the_keychain_not_the_record() {
        let s = McpServer { id: format!("t-{}", uuid::Uuid::new_v4()), enabled: true, ..stdio("docs", vec![]) };
        let stored = stash(&s).unwrap();
        assert_eq!(stored.env[0].value, "");
        assert!(!serde_json::to_string(&stored).unwrap().contains("s3cr3t"));
        assert_eq!(reveal(stored.clone()).env[0].value, "s3cr3t");
        forget_removed(&s, &McpServer::default());
        assert_eq!(reveal(stored).env[0].value, "");
    }

    #[test]
    fn claude_headless_config() {
        assert_eq!(claude_config(&[stdio("docs", vec![AgentKind::Codex])]), None);
        let cfg: Value = serde_json::from_str(&claude_config(&[stdio("docs", vec![AgentKind::Claude]), http("web")]).unwrap()).unwrap();
        assert_eq!(cfg["mcpServers"]["docs"], json!({"command":"npx","args":["-y","srv"],"env":{"TOKEN":"s3cr3t"}}));
        assert_eq!(cfg["mcpServers"]["web"], json!({"type":"http","url":"https://mcp.example/x","headers":{"Authorization":"Bearer t"}}));
    }
}
