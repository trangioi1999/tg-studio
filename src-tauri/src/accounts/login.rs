//! Signing an account in (in a terminal the app shows) and reading who it is.
//! Claude: `claude auth status --json` / `claude auth login`; Codex: `<CODEX_HOME>/auth.json`
//! / `codex login`. Passwords and tokens never pass through the app.
use crate::agents::adapters::AgentKind;
use crate::store::Store;
use crate::AppError;
use base64::Engine;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountInfo {
    pub logged_in: bool,
    pub email: Option<String>,
    pub plan: Option<String>,
    pub method: Option<String>,
}

pub fn parse_claude_status(json: &str) -> AccountInfo {
    let Ok(v) = serde_json::from_str::<Value>(json) else { return AccountInfo::default() };
    let text = |k: &str| v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
    AccountInfo {
        logged_in: v.get("loggedIn").and_then(Value::as_bool).unwrap_or(false),
        email: text("email"),
        plan: text("planTier").or_else(|| text("subscriptionType")),
        method: text("authMethod"),
    }
}

/// The payload of a JWT, without checking its signature: only to show who is signed in.
fn jwt_payload(token: &str) -> Option<Value> {
    let part = token.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(part.trim_end_matches('=')).ok()?;
    serde_json::from_slice(&bytes).ok()
}

pub fn parse_codex_auth(json: &str) -> AccountInfo {
    let Ok(v) = serde_json::from_str::<Value>(json) else { return AccountInfo::default() };
    if v.get("OPENAI_API_KEY").and_then(Value::as_str).is_some_and(|k| !k.is_empty()) {
        return AccountInfo { logged_in: true, method: Some("apiKey".into()), ..Default::default() };
    }
    let Some(payload) = v.pointer("/tokens/id_token").and_then(Value::as_str).and_then(jwt_payload) else { return AccountInfo::default() };
    AccountInfo {
        logged_in: true,
        email: payload.get("email").and_then(Value::as_str).map(String::from),
        plan: payload.pointer("/https:~1~1api.openai.com~1auth/chatgpt_plan_type").and_then(Value::as_str).map(String::from),
        method: Some("chatgpt".into()),
    }
}

fn account_of(store: &Store, id: &str) -> Result<(AgentKind, Option<std::path::PathBuf>, Option<super::Account>), AppError> {
    let state = super::load(store);
    let not_found = || app_err!("accounts.notFound", "Không tìm thấy tài khoản.");
    let (agent, id) = match id.split_once(':') {
        // `default:<agent>`: the agent's own configuration.
        Some((super::DEFAULT, agent)) => (serde_json::from_value(Value::String(agent.into())).map_err(|_| not_found())?, super::DEFAULT),
        _ => (state.find(id).ok_or_else(not_found)?.agent, id),
    };
    Ok((agent, super::dir_of(id), state.find(id).cloned()))
}

/// What a sign-in or status command of an account runs with: its folder, the proxy, and
/// without inherited credentials (`launch::credential_vars`) when it is not the default.
pub(crate) fn login_vars(agent: AgentKind, dir: Option<&std::path::Path>, proxy: &crate::system::proxy::ProxyEnv) -> (Vec<(String, String)>, Vec<String>) {
    let mut vars = proxy.for_agent(agent);
    let mut unset = Vec::new();
    if let Some(dir) = dir {
        let key = if agent == AgentKind::Codex { "CODEX_HOME" } else { "CLAUDE_CONFIG_DIR" };
        vars.push((key.into(), dir.to_string_lossy().into_owned()));
        unset = super::launch::credential_vars(agent).iter().map(|k| k.to_string()).collect();
    }
    (vars, unset)
}

fn apply(cmd: &mut tokio::process::Command, (vars, unset): &(Vec<(String, String)>, Vec<String>)) {
    for key in unset { cmd.env_remove(key); }
    cmd.envs(vars.iter().map(|(k, v)| (k, v)));
}

pub(crate) fn quiet_dir() -> std::path::PathBuf {
    // Never the home folder: Claude looks around its working folder and macOS would ask
    // for Desktop, Documents… on behalf of TG Studio.
    let dir = std::env::temp_dir().join("tg-studio-accounts");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// Who is signed in to an account (`id`, or `default:<agent>`).
#[tauri::command]
pub async fn account_info(store: tauri::State<'_, Store>, id: String) -> Result<AccountInfo, AppError> {
    let (agent, dir, _) = account_of(&store, &id)?;
    let env = login_vars(agent, dir.as_deref(), &crate::system::proxy::current(&store));
    match agent {
        AgentKind::Claude => {
            let Some(claude) = crate::system::env::which("claude") else { return Ok(AccountInfo::default()) };
            let mut cmd = crate::system::env::command(claude);
            cmd.args(["auth", "status", "--json"]).env("PATH", crate::system::env::login_path()).current_dir(quiet_dir())
                .stdin(std::process::Stdio::null()).kill_on_drop(true);
            apply(&mut cmd, &env);
            let out = tokio::time::timeout(std::time::Duration::from_secs(15), cmd.output()).await
                .map_err(|_| app_err!("accounts.infoFailed", "Không đọc được thông tin tài khoản: {detail}", detail = "quá 15 giây"))?
                .map_err(|e| app_err!("accounts.infoFailed", "Không đọc được thông tin tài khoản: {detail}", detail = e))?;
            Ok(parse_claude_status(&String::from_utf8_lossy(&out.stdout)))
        }
        AgentKind::Codex => {
            let home = dir.or_else(|| std::env::var_os("CODEX_HOME").map(Into::into)).or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".codex")));
            Ok(home.and_then(|h| std::fs::read_to_string(h.join("auth.json")).ok()).map(|j| parse_codex_auth(&j)).unwrap_or_default())
        }
        _ => Ok(AccountInfo::default()),
    }
}

/// Signs one account's CLI out (`claude auth logout`, `codex logout`) in its own config dir.
/// Only for a plan login: an API key or gateway account has nothing to sign out of.
#[tauri::command]
pub async fn sign_out(store: tauri::State<'_, Store>, id: String) -> Result<(), AppError> {
    let (agent, dir, account) = account_of(&store, &id)?;
    if account.as_ref().is_some_and(|a| a.kind != super::AccountKind::Subscription) {
        return Err(app_err!("accounts.signOutUnsupported", "Tài khoản này không đăng nhập bằng gói, không có gì để đăng xuất."));
    }
    let (program, args): (&str, &[&str]) = match agent {
        AgentKind::Claude => ("claude", &["auth", "logout"]),
        AgentKind::Codex => ("codex", &["logout"]),
        _ => return Err(app_err!("accounts.loginUnsupported", "{agent} chưa đăng nhập được từ app.", agent = agent.display_name())),
    };
    let Some(bin) = crate::system::env::which(program) else {
        return Err(app_err!("accounts.signOutFailed", "Không đăng xuất được: {detail}", detail = format!("không thấy {program}")));
    };
    let env = login_vars(agent, dir.as_deref(), &crate::system::proxy::current(&store));
    let mut cmd = crate::system::env::command(bin);
    cmd.args(args).env("PATH", crate::system::env::login_path()).current_dir(quiet_dir())
        .stdin(std::process::Stdio::null()).kill_on_drop(true);
    apply(&mut cmd, &env);
    let out = tokio::time::timeout(std::time::Duration::from_secs(20), cmd.output()).await
        .map_err(|_| app_err!("accounts.signOutFailed", "Không đăng xuất được: {detail}", detail = "quá 20 giây"))?
        .map_err(|e| app_err!("accounts.signOutFailed", "Không đăng xuất được: {detail}", detail = e))?;
    if !out.status.success() {
        let detail = String::from_utf8_lossy(&out.stderr).trim().chars().take(300).collect::<String>();
        return Err(app_err!("accounts.signOutFailed", "Không đăng xuất được: {detail}", detail = detail));
    }
    Ok(())
}

/// The plan limits of one account. Claude: `/usage` (local, no tokens) at most once a
/// minute per account; Codex: its own `sessions/`. None for a gateway or API key.
#[tauri::command]
pub async fn account_usage(store: tauri::State<'_, Store>, id: String) -> Result<Option<Vec<crate::usage::LimitWindow>>, AppError> {
    use std::collections::HashMap;
    use std::sync::Mutex;
    static LAST: Mutex<Option<HashMap<String, (std::time::Instant, Option<Vec<crate::usage::LimitWindow>>)>>> = Mutex::new(None);
    let (agent, dir, account) = account_of(&store, &id)?;
    if account.as_ref().is_some_and(|a| a.kind != super::AccountKind::Subscription) { return Ok(None); }
    let env = login_vars(agent, dir.as_deref(), &crate::system::proxy::current(&store));
    match agent {
        AgentKind::Codex => {
            let home = dir.or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".codex")));
            Ok(home.and_then(|h| crate::usage::latest_codex_limits(&h.join("sessions"))).map(|(w, _)| w))
        }
        AgentKind::Claude => {
            if let Some((at, cached)) = LAST.lock().unwrap().get_or_insert_with(HashMap::new).get(&id) {
                if at.elapsed() < std::time::Duration::from_secs(60) { return Ok(cached.clone()); }
            }
            let Some(claude) = crate::system::env::which("claude") else { return Ok(None) };
            let mut cmd = crate::system::env::command(claude);
            cmd.args(["-p", "/usage", "--output-format", "json", "--no-session-persistence"])
                .env("PATH", crate::system::env::login_path()).current_dir(quiet_dir()).stdin(std::process::Stdio::null()).kill_on_drop(true);
            apply(&mut cmd, &env);
            let out = tokio::time::timeout(std::time::Duration::from_secs(30), cmd.output()).await.ok().and_then(Result::ok);
            let windows = out.filter(|o| o.status.success())
                .and_then(|o| crate::usage::claude::parse_usage_output(&String::from_utf8_lossy(&o.stdout), chrono::Local::now()));
            LAST.lock().unwrap().get_or_insert_with(HashMap::new).insert(id, (std::time::Instant::now(), windows.clone()));
            Ok(windows)
        }
        _ => Ok(None),
    }
}

/// Opens a terminal (key `login:<id>`) running the agent's own login for this account.
#[tauri::command]
pub fn start_login(app: tauri::AppHandle, store: tauri::State<'_, Store>, terminals: tauri::State<'_, crate::system::terminal::Terminals>,
    id: String, cols: u16, rows: u16) -> Result<crate::system::terminal::TerminalInfo, AppError> {
    let (agent, dir, account) = account_of(&store, &id)?;
    let console = account.as_ref().is_some_and(|a| a.kind == super::AccountKind::ApiKey);
    if !matches!(agent, AgentKind::Claude | AgentKind::Codex) {
        return Err(app_err!("accounts.loginUnsupported", "{agent} chưa đăng nhập được từ app.", agent = agent.display_name()));
    }
    let (mut vars, unset) = login_vars(agent, dir.as_deref(), &crate::system::proxy::current(&store));
    // A private window or a profile of its own (`browser`), unless the default browser is chosen.
    let opener = super::browser::opener_for(&store, super::browser::profile_dir(dir.as_deref(), &id));
    let mut watch: Option<Box<dyn FnMut(&str) + Send>> = None;
    let (program, args): (&str, Vec<String>) = if agent == AgentKind::Claude {
        if let Some(script) = opener.as_ref().and_then(|o| super::browser::write_script(o, dir.as_deref(), &id)) {
            vars.push(("BROWSER".into(), script));
        }
        ("claude", vec!["auth".into(), "login".into(), if console { "--console" } else { "--claudeai" }.into()])
    } else if let Some(opener) = opener {
        // Codex always opens the default browser; with a device code it opens none, and the
        // app opens the link it prints, once.
        let (mut seen, mut done) = (String::new(), false);
        watch = Some(Box::new(move |data: &str| {
            if done || seen.len() > 16_000 { return; }
            seen.push_str(data);
            if let Some(url) = super::browser::first_url(&seen) {
                done = true;
                opener.open(&url);
            }
        }));
        ("codex", vec!["login".into(), "--device-auth".into()])
    } else {
        ("codex", vec!["login".into()])
    };
    crate::accounts::login::open_terminal(app, terminals, &format!("login:{id}"), program, &args, &vars, &unset, cols, rows, watch)
}

#[allow(clippy::too_many_arguments)]
fn open_terminal(app: tauri::AppHandle, terminals: tauri::State<'_, crate::system::terminal::Terminals>, key: &str, program: &str, args: &[String],
    vars: &[(String, String)], unset: &[String], cols: u16, rows: u16, watch: Option<Box<dyn FnMut(&str) + Send>>) -> Result<crate::system::terminal::TerminalInfo, AppError> {
    use tauri::Emitter;
    let id = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
    let (out_id, exit_id, out_app) = (id.clone(), id.clone(), app.clone());
    let watch = std::sync::Mutex::new(watch);
    let mut assigned = id.lock().unwrap_or_else(|e| e.into_inner());
    let info = terminals.open_program(key, &quiet_dir(), cols, rows, program, args, vars, unset, move |data| {
        if let Some(watch) = watch.lock().unwrap_or_else(|e| e.into_inner()).as_mut() { watch(&data); }
        let id = out_id.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let _ = out_app.emit("terminal-output", serde_json::json!({ "id": id, "data": data }));
    }, move |code| {
        let id = exit_id.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let _ = app.emit("terminal-exit", serde_json::json!({ "id": id, "code": code }));
    })?;
    *assigned = info.id.clone();
    Ok(info)
}

/// Signs a Codex account in with an API key, given to `codex login --with-api-key` on stdin.
/// Codex keeps it in the account's `auth.json` (0600); the app keeps no copy.
#[tauri::command]
pub async fn codex_api_login(store: tauri::State<'_, Store>, id: String, key: String) -> Result<(), AppError> {
    use tokio::io::AsyncWriteExt;
    let (agent, dir, _) = account_of(&store, &id)?;
    let (AgentKind::Codex, Some(dir)) = (agent, dir) else { return Err(app_err!("accounts.notFound", "Không tìm thấy tài khoản.")) };
    let codex = crate::system::env::which("codex").ok_or_else(|| app_err!("task.binaryMissing", "Không tìm thấy `{binary}` trong PATH.", binary = "codex"))?;
    let failed = |e: String| app_err!("accounts.loginFailed", "Đăng nhập không thành công: {detail}", detail = e);
    let env = login_vars(agent, Some(&dir), &crate::system::proxy::current(&store));
    let mut cmd = crate::system::env::command(codex);
    apply(&mut cmd, &env);
    let mut child = cmd.args(["login", "--with-api-key"])
        .env("PATH", crate::system::env::login_path()).current_dir(quiet_dir())
        .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::piped()).kill_on_drop(true)
        .spawn().map_err(|e| failed(e.to_string()))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(key.trim().as_bytes()).await.map_err(|e| failed(e.to_string()))?;
    }
    let out = child.wait_with_output().await.map_err(|e| failed(e.to_string()))?;
    if out.status.success() { Ok(()) } else { Err(failed(String::from_utf8_lossy(&out.stderr).trim().to_string())) }
}

/// `~/.claude/settings.json` without the keys a paste would drop, to fill the paste box.
#[tauri::command]
pub fn import_claude_settings() -> Result<String, AppError> {
    let path = std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".claude/settings.json"));
    let text = path.and_then(|p| std::fs::read_to_string(p).ok()).unwrap_or_else(|| "{}".into());
    let mut value: Value = serde_json::from_str(&text).unwrap_or(Value::Object(Default::default()));
    if let Some(map) = value.as_object_mut() { map.retain(|k, _| super::blocked(k).is_none()); }
    Ok(serde_json::to_string_pretty(&value).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Review: on a network that only lets the proxy out, sign-in and status go through it too.
    #[test]
    fn login_vars_add_dir_and_proxy() {
        let settings = crate::system::proxy::ProxySettings { mode: crate::system::proxy::ProxyMode::Manual, url: "http://p.example:3128".into(), ..Default::default() };
        let proxy = crate::system::proxy::build(&settings, None, None).unwrap();
        let dir = std::path::Path::new("/tmp/acc");
        let (vars, unset) = login_vars(AgentKind::Claude, Some(dir), &proxy);
        assert!(vars.contains(&("CLAUDE_CONFIG_DIR".to_string(), "/tmp/acc".to_string())));
        assert!(vars.iter().any(|(k, v)| k == "HTTPS_PROXY" && v == "http://p.example:3128"));
        assert!(unset.iter().any(|k| k == "ANTHROPIC_API_KEY"));
        let (vars, unset) = login_vars(AgentKind::Codex, None, &crate::system::proxy::ProxyEnv::off());
        assert!(vars.is_empty() && unset.is_empty(), "tài khoản mặc định giữ nguyên môi trường");
    }

    #[test]
    fn claude_status_json_is_read() {
        let info = parse_claude_status(r#"{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","email":"an@example.com","orgName":"An","subscriptionType":"max","planTier":"max_5x"}"#);
        assert_eq!(info, AccountInfo { logged_in: true, email: Some("an@example.com".into()), plan: Some("max_5x".into()), method: Some("claude.ai".into()) });
        assert!(!parse_claude_status(r#"{"loggedIn":false}"#).logged_in);
        assert_eq!(parse_claude_status("not json"), AccountInfo::default());
        assert_eq!(parse_claude_status(r#"{"loggedIn":true,"subscriptionType":"pro"}"#).plan.as_deref(), Some("pro"));
    }

    fn jwt(payload: &str) -> String {
        let enc = |s: &str| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(s);
        format!("{}.{}.sig", enc(r#"{"alg":"none"}"#), enc(payload))
    }

    #[test]
    fn codex_auth_json_reads_email_and_plan() {
        let token = jwt(r#"{"email":"an@example.com","https://api.openai.com/auth":{"chatgpt_plan_type":"plus"}}"#);
        let info = parse_codex_auth(&format!(r#"{{"OPENAI_API_KEY":null,"tokens":{{"id_token":"{token}"}}}}"#));
        assert_eq!(info, AccountInfo { logged_in: true, email: Some("an@example.com".into()), plan: Some("plus".into()), method: Some("chatgpt".into()) });
    }

    #[test]
    fn codex_api_key_auth_has_no_email() {
        let info = parse_codex_auth(r#"{"OPENAI_API_KEY":"sk-abc"}"#);
        assert_eq!(info, AccountInfo { logged_in: true, email: None, plan: None, method: Some("apiKey".into()) });
        assert!(!parse_codex_auth("{}").logged_in);
        assert!(!parse_codex_auth("").logged_in);
    }
}
