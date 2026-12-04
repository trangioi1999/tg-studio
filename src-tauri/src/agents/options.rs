//! Model and effort choices. ACP agents describe their session settings as
//! `configOptions` (see claude-agent-acp's `session-config-ids.js`); the app reads the
//! model and effort selects from there instead of keeping its own list.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::acp::client::{method_not_found, AcpClient, ClientHandler, HandlerFuture};
use crate::acp::conn::AgentConn;
use crate::agents::adapters::{setup_timeout, AgentKind};
use crate::system::env;
use crate::AppError;

/// What the user picked in the composer. `None` keeps the agent's own default.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionPrefs {
    pub model: Option<String>,
    pub effort: Option<String>,
}

impl SessionPrefs {
    pub fn is_empty(&self) -> bool { self.model.is_none() && self.effort.is_none() }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub value: String,
    pub name: String,
    pub description: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConfigSelect {
    pub id: String,
    pub current: String,
    pub options: Vec<Choice>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentOptions {
    pub model: Option<ConfigSelect>,
    pub effort: Option<ConfigSelect>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentCommand {
    pub name: String,
    pub description: String,
    pub kind: String,
    pub source: Option<String>,
    pub plugin: Option<String>,
    pub hint: Option<String>,
    pub insert: String,
}

/// The command list a notification carries: ACP's `available_commands_update`, or Kiro's
/// own `_kiro.dev/commands/available` (its skills are slash commands since Kiro CLI 2.1).
pub fn commands_in(method: &str, params: &Value) -> Option<Value> {
    if method == "session/update" && params["update"]["sessionUpdate"] == "available_commands_update" {
        return Some(params["update"].clone());
    }
    if method.trim_start_matches('_') == "kiro.dev/commands/available" {
        let commands: Vec<Value> = params["commands"].as_array().into_iter().flatten()
            .filter(|c| c["meta"]["type"] != "prompt")
            .map(|c| json!({ "name": c["name"], "description": c["description"], "input": { "hint": c["meta"]["hint"] } }))
            .collect();
        return Some(json!({ "availableCommands": commands }));
    }
    None
}

/// A Kiro skill folder with this name: in the project, else in the user's home.
fn kiro_skill(name: &str, cwd: Option<&Path>) -> Option<&'static str> {
    if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." { return None; }
    let has = |root: &Path| root.join(".kiro/skills").join(name).join("SKILL.md").is_file();
    if cwd.is_some_and(has) { return Some("project"); }
    crate::agents::detect::home_dir().filter(|h| has(Path::new(h))).map(|_| "user")
}

/// Kiro skills on disk, for when Kiro does not list them itself.
fn kiro_disk_skills(cwd: Option<&Path>) -> Vec<AgentCommand> {
    let mut roots: Vec<(&str, std::path::PathBuf)> = Vec::new();
    if let Some(dir) = cwd { roots.push(("project", dir.join(".kiro/skills"))); }
    if let Some(home) = crate::agents::detect::home_dir() { roots.push(("user", Path::new(&home).join(".kiro/skills"))); }
    let mut found = Vec::new();
    for (source, root) in roots {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        let mut dirs: Vec<_> = entries.flatten().filter(|e| e.path().join("SKILL.md").is_file()).collect();
        dirs.sort_by_key(|e| e.file_name());
        for entry in dirs {
            let Some(name) = entry.file_name().to_str().map(str::to_string) else { continue };
            let description = std::fs::read_to_string(entry.path().join("SKILL.md")).ok()
                .and_then(|text| crate::integrations::skills::front_matter(&text).ok()).map(|(_, d)| d).unwrap_or_default();
            found.push(AgentCommand { insert: format!("/{name} "), name, description, kind: "skill".into(), source: Some(source.into()), plugin: None, hint: None });
        }
    }
    found
}

pub fn parse_commands(agent: AgentKind, update: &Value, cwd: Option<&Path>) -> Vec<AgentCommand> {
    let mut parsed = parse_listed(agent, update, cwd);
    if agent == AgentKind::Kiro {
        for skill in kiro_disk_skills(cwd) {
            if !parsed.iter().any(|c| c.name == skill.name) { parsed.push(skill); }
        }
    }
    parsed
}

fn parse_listed(agent: AgentKind, update: &Value, cwd: Option<&Path>) -> Vec<AgentCommand> {
    let Some(commands) = update["availableCommands"].as_array() else { return vec![]; };
    commands.iter().filter_map(|command| {
        let name = command["name"].as_str().map(|n| if agent == AgentKind::Kiro { n.trim_start_matches('/') } else { n }).filter(|name| !name.is_empty())?;
        let mut description = command["description"].as_str().unwrap_or_default();
        let mut source = None;
        let mut plugin = None;
        let mut kind = "command";
        let mut insert = format!("/{name} ");
        match agent {
            AgentKind::Claude => {
                if let Some(text) = description.strip_suffix(" (project)") {
                    description = text;
                    source = Some("project".into());
                    kind = "skill";
                } else if let Some(text) = description.strip_suffix(" (user)") {
                    description = text;
                    source = Some("user".into());
                    kind = "skill";
                } else if name.contains(':') {
                    if let Some((prefix, text)) = description.strip_prefix('(').and_then(|d| d.split_once(") ")) {
                        description = text;
                        source = Some("plugin".into());
                        plugin = Some(prefix.to_string());
                        kind = "skill";
                    }
                }
            }
            AgentKind::Codex => {
                if let Some(skill) = name.strip_prefix('$') {
                    kind = "skill";
                    insert = format!("{name} ");
                    if let Some((prefix, _)) = skill.split_once(':') {
                        source = Some("plugin".into());
                        plugin = Some(prefix.to_string());
                    } else {
                        // Only a skill directory name can identify a project skill.
                        let local = !skill.is_empty() && !skill.contains(['/', '\\']) && skill != "." && skill != ".."
                            && cwd.is_some_and(|dir| dir.join(".agents/skills").join(skill).join("SKILL.md").is_file());
                        source = Some(if local { "project" } else { "user" }.into());
                    }
                }
            }
            AgentKind::Kiro => {
                if let Some(where_) = kiro_skill(name, cwd) {
                    kind = "skill";
                    source = Some(where_.into());
                }
            }
            AgentKind::Gemini => {}
        }
        Some(AgentCommand {
            name: name.into(), description: description.into(), kind: kind.into(), source, plugin,
            hint: command["input"]["hint"].as_str().map(str::to_string), insert,
        })
    }).collect()
}

/// Finds a select by its ACP category, then by the ids agents are known to use.
fn select(config: &Value, category: &str, ids: &[&str]) -> Option<ConfigSelect> {
    let all = config.as_array()?;
    let found = all.iter().find(|o| o["category"] == category)
        .or_else(|| all.iter().find(|o| o["id"].as_str().is_some_and(|id| ids.contains(&id))))?;
    if found["type"].as_str().is_some_and(|t| t != "select") { return None; }
    // Options may be flat or grouped (`{ group, name, options }`).
    let flat: Vec<&Value> = found["options"].as_array()?.iter()
        .flat_map(|o| match o["options"].as_array() { Some(group) => group.iter().collect::<Vec<_>>(), None => vec![o] })
        .collect();
    let options: Vec<Choice> = flat.into_iter().filter_map(|o| Some(Choice {
        value: o["value"].as_str()?.to_string(),
        name: o["name"].as_str().or(o["value"].as_str())?.to_string(),
        description: o["description"].as_str().map(str::to_string),
    })).collect();
    if options.is_empty() { return None; }
    Some(ConfigSelect { id: found["id"].as_str()?.to_string(), current: found["currentValue"].as_str().unwrap_or_default().to_string(), options })
}

pub fn parse(config: &Value) -> AgentOptions {
    AgentOptions {
        model: select(config, "model", &["model"]),
        effort: select(config, "thought_level", &["effort", "reasoning_effort", "thought_level"]),
    }
}

/// Applies the picks to an open session. The model goes first because it decides which
/// effort levels exist. Returns notes for the user about picks the agent does not offer.
pub async fn apply(client: &dyn AgentConn, session_id: &str, prefs: &SessionPrefs) -> Vec<AppError> {
    let mut notes = Vec::new();
    for (wanted, kind) in [(&prefs.model, "model"), (&prefs.effort, "effort")] {
        let Some(wanted) = wanted else { continue };
        let options = parse(&client.config_options());
        let Some(select) = (if kind == "model" { options.model } else { options.effort }) else {
            notes.push(if kind == "model" {
                app_err!("task.noteNoModelChoice", "Agent này không cho chọn model, dùng mặc định.")
            } else {
                app_err!("task.noteNoEffortChoice", "Agent này không cho chọn mức suy nghĩ, dùng mặc định.")
            });
            continue;
        };
        if select.current == *wanted { continue; }
        if !select.options.iter().any(|o| o.value == *wanted) {
            notes.push(app_err!("task.noteChoiceMissing", "Không có lựa chọn “{wanted}”, dùng “{current}”.", wanted = wanted, current = &select.current));
            continue;
        }
        if let Err(e) = client.set_config_option(session_id, &select.id, wanted).await { notes.push(e.into()); }
    }
    notes
}

/// Headless (read-only) runs take the picks as CLI flags. `default` means no flag.
pub fn headless_flags(agent: AgentKind, prefs: &SessionPrefs) -> Vec<String> {
    let model = prefs.model.as_deref().filter(|m| !m.is_empty() && *m != "default");
    let effort = prefs.effort.as_deref().filter(|e| !e.is_empty() && *e != "default");
    let mut flags = Vec::new();
    match agent {
        AgentKind::Claude => {
            if let Some(m) = model { flags.extend(["--model".to_string(), m.to_string()]); }
            if let Some(e) = effort { flags.extend(["--effort".to_string(), e.to_string()]); }
        }
        AgentKind::Codex => {
            // codex-acp may name a model with its effort ("gpt-5-codex/high"); the CLI takes them apart.
            if let Some(m) = model {
                let (name, level) = m.split_once('/').map(|(a, b)| (a, Some(b))).unwrap_or((m, None));
                flags.extend(["-m".to_string(), name.to_string()]);
                if let Some(level) = effort.or(level) { flags.extend(["-c".to_string(), format!("model_reasoning_effort=\"{level}\"")]); }
            } else if let Some(e) = effort {
                flags.extend(["-c".to_string(), format!("model_reasoning_effort=\"{e}\"")]);
            }
        }
        AgentKind::Gemini | AgentKind::Kiro => {}
    }
    flags
}

/// Listens to nothing: a probe session never prompts.
struct Silent;
impl ClientHandler for Silent {
    fn on_notification(&self, _: &str, _: Value) {}
    fn on_request(&self, method: String, _: Value) -> HandlerFuture { Box::pin(async move { Err(method_not_found(&method)) }) }
    fn on_closed(&self) {}
}

/// Opens a session without prompting (no tokens are spent) to read what the agent offers.
#[tauri::command]
pub async fn agent_options(store: tauri::State<'_, crate::store::Store>, agent: AgentKind, cwd: Option<String>, account: Option<String>) -> Result<AgentOptions, AppError> {
    let launch = crate::accounts::launch::launch_env(&store, agent, account.as_deref())?;
    options_for(agent, cwd, &launch.env, &launch.unset).await
}

pub(crate) async fn options_for(agent: AgentKind, cwd: Option<String>, account_env: &[(String, String)], unset: &[String]) -> Result<AgentOptions, AppError> {
    probe_session(agent, cwd, account_env, unset, Arc::new(Silent), |client, _, _| async move {
        Ok(parse(&client.config_options()))
    }).await
}

/// One question for an ACP agent (Gemini, Kiro) that must change nothing: every permission it
/// asks is refused, and the app's client offers no file or terminal methods. Keeps the text.
#[derive(Default)]
struct ReadOnly(std::sync::Mutex<String>, Option<crate::acp::handlers::Sandbox>);
impl ClientHandler for ReadOnly {
    fn on_notification(&self, method: &str, params: Value) {
        let update = &params["update"];
        if method == "session/update" && update["sessionUpdate"] == "agent_message_chunk" && update["content"]["type"] == "text" {
            if let Some(text) = update["content"]["text"].as_str() { self.0.lock().unwrap().push_str(text); }
        }
    }
    fn on_request(&self, method: String, params: Value) -> HandlerFuture {
        // Reading the folder is fine (the client says it can, and Kiro reads through it);
        // writing and commands are refused with a reason, as in Chỉ hỏi.
        let refused = |m: &str| crate::acp::transport::RpcError { code: -32000, message: m.into(), data: None };
        match method.as_str() {
            "fs/read_text_file" => {
                let read = match &self.1 { Some(sandbox) => sandbox.read_text_file(&params), None => Err(refused("Không có thư mục để đọc.")) };
                return Box::pin(async move { read });
            }
            // i18n: agent
            "fs/write_text_file" => return Box::pin(async move { Err(refused("Chỉ đọc: không được ghi tệp.")) }),
            // i18n: agent
            m if m.starts_with("terminal/") => return Box::pin(async move { Err(refused("Chỉ đọc: không được chạy lệnh.")) }),
            _ => {}
        }
        Box::pin(async move {
            if method != "session/request_permission" { return Err(method_not_found(&method)); }
            let reject = params["options"].as_array().into_iter().flatten()
                .find(|o| o["kind"] == "reject_once" || o["kind"] == "reject_always").and_then(|o| o["optionId"].as_str());
            Ok(match reject {
                Some(id) => json!({"outcome": {"outcome": "selected", "optionId": id}}),
                None => json!({"outcome": {"outcome": "cancelled"}}),
            })
        })
    }
    fn on_closed(&self) {}
}

/// Asks an ACP agent once in `cwd` and returns what it wrote. Every tool permission is refused,
/// so it can only answer from the prompt. `limit` bounds the turn.
pub(crate) async fn ask_read_only(agent: AgentKind, cwd: &Path, account_env: &[(String, String)], unset: &[String], prompt: String, limit: Duration) -> Result<String, AppError> {
    let handler = Arc::new(ReadOnly(Default::default(), crate::acp::handlers::Sandbox::new(cwd).ok()));
    let text = handler.clone();
    probe_session(agent, Some(cwd.to_string_lossy().into_owned()), account_env, unset, handler, move |client, _, id| async move {
        match tokio::time::timeout(limit, client.prompt_turn(&id, &prompt)).await {
            Ok(Ok(_)) => Ok(text.0.lock().unwrap().clone()),
            Ok(Err(e)) => Err(app_err!("task.commitMessageFailed", "Không viết được nội dung commit: {detail}", detail = e)),
            Err(_) => { let _ = client.cancel(&id); Err(app_err!("task.commitMessageFailed", "Không viết được nội dung commit: {detail}", detail = "quá 2 phút")) }
        }
    }).await
}

struct CommandsHandler(std::sync::Mutex<Option<tokio::sync::oneshot::Sender<Value>>>);
impl ClientHandler for CommandsHandler {
    fn on_notification(&self, method: &str, params: Value) {
        if let Some(update) = commands_in(method, &params) {
            if let Some(sender) = self.0.lock().unwrap().take() {
                let _ = sender.send(update);
            }
        }
    }
    fn on_request(&self, method: String, _: Value) -> HandlerFuture { Box::pin(async move { Err(method_not_found(&method)) }) }
    fn on_closed(&self) {}
}

#[tauri::command]
pub async fn agent_commands(store: tauri::State<'_, crate::store::Store>, agent: AgentKind, cwd: Option<String>, account: Option<String>) -> Result<Vec<AgentCommand>, AppError> {
    let launch = crate::accounts::launch::launch_env(&store, agent, account.as_deref())?;
    commands_for(agent, cwd, &launch.env, &launch.unset).await
}

pub(crate) async fn commands_for(agent: AgentKind, cwd: Option<String>, account_env: &[(String, String)], unset: &[String]) -> Result<Vec<AgentCommand>, AppError> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let handler = Arc::new(CommandsHandler(std::sync::Mutex::new(Some(sender))));
    probe_session(agent, cwd, account_env, unset, handler, move |_, dir, _| async move {
        Ok(wait_commands(agent, &dir, receiver).await)
    }).await
}

async fn wait_commands(agent: AgentKind, dir: &Path, receiver: tokio::sync::oneshot::Receiver<Value>) -> Vec<AgentCommand> {
    match tokio::time::timeout(Duration::from_secs(5), receiver).await {
        Ok(Ok(update)) => parse_commands(agent, &update, Some(dir)),
        // Nothing listed: Kiro's skills on disk still are.
        _ => parse_commands(agent, &Value::Null, Some(dir)),
    }
}

/// Both probes share setup and cleanup, including failures; neither sends a prompt.
async fn probe_session<T, F, Fut>(agent: AgentKind, cwd: Option<String>, account_env: &[(String, String)], unset: &[String], handler: Arc<dyn ClientHandler>, read: F) -> Result<T, AppError>
where F: FnOnce(Arc<AcpClient>, PathBuf, String) -> Fut, Fut: std::future::Future<Output = Result<T, AppError>> {
    let (program, args) = agent.acp_command(env::which).ok_or_else(|| app_err!("agents.adapterMissing", "Không tìm thấy adapter cho {agent}.", agent = agent.display_name()))?;
    let dir = cwd.map(std::path::PathBuf::from).filter(|d| d.is_dir()).unwrap_or_else(std::env::temp_dir);
    let mut process = env::command(&program);
    for key in unset { process.env_remove(key); }
    process.args(&args).current_dir(&dir).env("PATH", env::login_path()).envs(account_env.iter().map(|(k, v)| (k, v)))
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    env::isolate(&mut process);
    env::adapter_env(&mut process);
    let mut child = process.spawn().map_err(|e| app_err!("agents.adapterSpawnFailed", "Không chạy được {program}: {detail}", program = program.display(), detail = e))?;
    let pid = child.id();
    // "Internal error" alone says nothing; the adapter's own log says why. Keep its tail.
    let stderr = child.stderr.take().expect("piped stderr");
    let log = Arc::new(std::sync::Mutex::new(std::collections::VecDeque::<String>::new()));
    let collector = {
        let log = log.clone();
        tokio::spawn(async move {
            use tokio::io::AsyncBufReadExt;
            let mut lines = tokio::io::BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let mut tail = log.lock().unwrap();
                if tail.len() == STDERR_TAIL { tail.pop_front(); }
                tail.push_back(line);
            }
        })
    };
    let timeout = setup_timeout(&program);
    let client = Arc::new(AcpClient::start_with_timeout(child.stdout.take().expect("piped stdout"), child.stdin.take().expect("piped stdin"), handler, timeout));
    let probe = async {
        let failed = |e: String| app_err!("agents.probeFailed", "{detail}", detail = e);
        client.initialize().await.map_err(failed)?;
        client.new_session(&dir, serde_json::json!([])).await.map_err(failed)
    };
    let result = tokio::time::timeout(timeout + Duration::from_secs(5), probe).await
        .unwrap_or_else(|_| Err(app_err!("agents.probeTimeout", "{agent} không trả lời kịp.", agent = agent.display_name())));
    let result = match result {
        Ok(id) => read(client.clone(), dir, id).await,
        Err(error) => Err(error),
    };
    client.close();
    if let Some(pid) = pid { env::kill_tree(pid).await; }
    let _ = child.kill().await;
    let _ = child.wait().await;
    collector.abort();
    let tail: Vec<String> = log.lock().unwrap().iter().cloned().collect();
    result.map_err(|e| with_adapter_log(e, &tail))
}

/// `with_log` for the message; the UI gets the lines as `params.log` (and `params.hint`) and
/// adds them after the translated text (`errorText`).
fn with_adapter_log(mut error: AppError, tail: &[String]) -> AppError {
    let lines: Vec<&str> = tail.iter().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
    if lines.is_empty() { return error; }
    if lines.iter().any(|l| l.contains("Claude native binary not found")) {
        error.params.insert("hint".into(), "claudeExe".into());
    }
    error.params.insert("log".into(), lines.join("\n").into());
    error.message = with_log(error.message, tail);
    error
}

const STDERR_TAIL: usize = 12;

/// The error, then the adapter's last log lines (lines that are only noise left out).
fn with_log(error: String, tail: &[String]) -> String {
    let lines: Vec<&str> = tail.iter().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
    if lines.is_empty() { return error; }
    let hint = if lines.iter().any(|l| l.contains("Claude native binary not found")) {
        "\n\nAdapter Claude không tìm thấy claude.exe. Cài Claude Code (https://claude.ai/install.ps1 hoặc npm i -g @anthropic-ai/claude-code), chạy `claude` một lần để đăng nhập, rồi mở lại TG Studio."
    } else { "" };
    format!("{error}{hint}\n\nLog của adapter:\n{}", lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::acp::fake;
    use serde_json::json;

    fn commands_fixture(agent: AgentKind) -> Value {
        let raw = match agent {
            AgentKind::Claude => include_str!("../../tests/fixtures/claude-agent-acp/0.100.0/available-commands.json"),
            _ => include_str!("../../tests/fixtures/codex-acp/2.5.0/available-commands.json"),
        };
        serde_json::from_str::<Value>(raw).unwrap()["params"]["update"].clone()
    }

    struct TempRepo(PathBuf);
    impl TempRepo {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("tg-commands-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn skill(&self, path: &str) {
            let path = self.0.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "---\nname: tg-live-skill\ndescription: Skill kiểm tra danh sách lệnh\n---\nChỉ trả lời khi được gọi.\n").unwrap();
        }
    }
    impl Drop for TempRepo {
        fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn claude_commands_fixture_classifies_sources_and_preserves_order_and_hint() {
        let update = commands_fixture(AgentKind::Claude);
        let commands = parse_commands(AgentKind::Claude, &update, None);
        assert_eq!(commands.len(), 9);
        for (command, raw) in commands.iter().zip(update["availableCommands"].as_array().unwrap()) {
            assert_eq!(command.name, raw["name"].as_str().unwrap());
            assert_eq!(command.insert, format!("/{} ", command.name));
        }
        for (index, source) in [(0, "project"), (1, "user"), (2, "plugin"), (3, "plugin")] {
            let command = &commands[index];
            assert_eq!(command.kind, "skill");
            assert_eq!(command.source.as_deref(), Some(source));
            assert!(!command.description.ends_with(&format!(" ({source})")));
            if source == "plugin" {
                assert_eq!(command.plugin.as_deref(), Some("superpowers"));
                assert!(!command.description.starts_with("(superpowers) "));
            } else { assert!(command.plugin.is_none()); }
        }
        for command in &commands[4..] {
            assert_eq!(command.kind, "command");
            assert!(command.source.is_none());
            assert!(command.plugin.is_none());
        }
        assert_eq!(commands[5].hint.as_deref(), update["availableCommands"][5]["input"]["hint"].as_str());
        assert!(commands[0].hint.is_none());
    }

    #[test]
    fn codex_commands_fixture_uses_project_directory_and_plugin_name() {
        let repo = TempRepo::new();
        let update = commands_fixture(AgentKind::Codex);
        assert_eq!(parse_commands(AgentKind::Codex, &update, None)[4].source.as_deref(), Some("user"));
        repo.skill(".agents/skills/tg-codex-skill/SKILL.md");
        let commands = parse_commands(AgentKind::Codex, &update, Some(&repo.0));
        assert_eq!(commands.len(), 6);
        assert_eq!(commands[0].name, "plan");
        assert_eq!(commands[0].kind, "command");
        assert_eq!(commands[0].insert, "/plan ");
        assert!(commands[0].source.is_none());
        assert_eq!(commands[4].kind, "skill");
        assert_eq!(commands[4].source.as_deref(), Some("project"));
        assert_eq!(commands[4].insert, "$tg-codex-skill ");
        assert_eq!(commands[5].source.as_deref(), Some("plugin"));
        assert_eq!(commands[5].plugin.as_deref(), Some("documents"));
        assert_eq!(commands[5].insert, "$documents:documents ");
    }

    #[test]
    fn kiro_skills_of_the_project_are_listed_even_when_kiro_does_not() {
        let dir = std::env::temp_dir().join(format!("tg-kiro-{}", uuid::Uuid::new_v4()));
        for (name, desc) in [("pr-review", "Review a PR"), ("deploy", "Ship it")] {
            std::fs::create_dir_all(dir.join(".kiro/skills").join(name)).unwrap();
            std::fs::write(dir.join(".kiro/skills").join(name).join("SKILL.md"), format!("---\nname: {name}\ndescription: {desc}\n---\nBody")).unwrap();
        }
        let update = json!({"availableCommands":[{"name":"/pr-review","description":"Kiro's text"},{"name":"/context","description":"Show context"}]});
        let commands = parse_commands(AgentKind::Kiro, &update, Some(&dir));
        let by = |n: &str| commands.iter().find(|c| c.name == n).unwrap().clone();
        assert_eq!((by("pr-review").kind.as_str(), by("pr-review").source.as_deref(), by("pr-review").description.as_str()), ("skill", Some("project"), "Kiro's text"));
        assert_eq!(by("context").kind, "command");
        assert_eq!((by("deploy").kind.as_str(), by("deploy").insert.as_str(), by("deploy").description.as_str()), ("skill", "/deploy ", "Ship it"));
        assert_eq!(commands.iter().filter(|c| c.name == "pr-review").count(), 1);
        // Kiro's own notification is read like ACP's.
        let kiro = commands_in("_kiro.dev/commands/available", &json!({"commands":[{"name":"/x","description":"d"}]})).unwrap();
        assert_eq!(kiro["availableCommands"][0]["name"], "/x");
        assert!(commands_in("session/update", &json!({"update":{"sessionUpdate":"plan"}})).is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn commands_ignore_missing_names_and_other_agents_keep_commands() {
        assert!(parse_commands(AgentKind::Claude, &Value::Null, None).is_empty());
        let update = json!({"availableCommands":[{}, {"name":""}, {"name":"$skill", "description":"Test (project)"}]});
        for agent in [AgentKind::Gemini, AgentKind::Kiro] {
            let commands = parse_commands(agent, &update, None);
            assert_eq!(commands.len(), 1);
            assert_eq!(commands[0].kind, "command");
            assert_eq!(commands[0].description, "Test (project)");
            assert_eq!(commands[0].insert, "/$skill ");
            assert!(commands[0].source.is_none());
        }
    }

    #[tokio::test]
    async fn commands_handler_retains_only_first_matching_update_including_empty_list() {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        let handler = CommandsHandler(std::sync::Mutex::new(Some(sender)));
        handler.on_notification("other", json!({"update": commands_fixture(AgentKind::Claude)}));
        handler.on_notification("session/update", json!({"update":{"sessionUpdate":"plan"}}));
        let first = json!({"sessionUpdate":"available_commands_update", "availableCommands":[]});
        handler.on_notification("session/update", json!({"update": first}));
        handler.on_notification("session/update", json!({"update": commands_fixture(AgentKind::Claude)}));
        assert_eq!(receiver.await.unwrap(), first);
    }

    #[tokio::test]
    async fn commands_wait_accepts_delayed_update_and_times_out_when_none_arrives() {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            tokio::task::yield_now().await;
            sender.send(commands_fixture(AgentKind::Claude)).unwrap();
        });
        assert_eq!(wait_commands(AgentKind::Claude, &std::env::temp_dir(), receiver).await.len(), 9);
        let (_sender, receiver) = tokio::sync::oneshot::channel();
        assert!(tokio::time::timeout(Duration::from_secs(6), wait_commands(AgentKind::Claude, &std::env::temp_dir(), receiver)).await.unwrap().is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn live_agent_commands_lists_project_skill() {
        let repo = TempRepo::new();
        repo.skill(".claude/skills/tg-live-skill/SKILL.md");
        let commands = commands_for(AgentKind::Claude, Some(repo.0.to_string_lossy().into_owned()), &[], &[]).await.unwrap();
        assert!(commands.iter().any(|command| command.name == "tg-live-skill" && command.source.as_deref() == Some("project")));
    }

    fn claude_like() -> Value {
        json!([
            { "id": "mode", "name": "Mode", "category": "mode", "type": "select", "currentValue": "default", "options": [{ "value": "default", "name": "Default" }] },
            { "id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": "default", "options": [
                { "value": "default", "name": "Default (recommended)", "description": "Sonnet" },
                { "value": "opus", "name": "Opus" },
                { "value": "haiku", "name": "Haiku", "description": "Fastest" }
            ] },
            { "id": "effort", "name": "Effort", "category": "thought_level", "type": "select", "currentValue": "default", "options": [
                { "value": "default", "name": "Default" }, { "value": "low", "name": "Low" }, { "value": "high", "name": "High" }
            ] }
        ])
    }

    #[test]
    fn reads_model_and_effort_by_category() {
        let o = parse(&claude_like());
        let model = o.model.unwrap();
        assert_eq!(model.id, "model");
        assert_eq!(model.current, "default");
        assert_eq!(model.options.iter().map(|c| c.value.as_str()).collect::<Vec<_>>(), ["default", "opus", "haiku"]);
        assert_eq!(model.options[2].description.as_deref(), Some("Fastest"));
        assert_eq!(o.effort.unwrap().options.len(), 3);
    }

    #[test]
    fn grouped_options_ids_without_category_and_nothing_offered() {
        let config = json!([{ "id": "reasoning_effort", "type": "select", "currentValue": "medium", "options": [
            { "group": "g", "name": "Levels", "options": [{ "value": "medium", "name": "Medium" }, { "value": "high", "name": "High" }] }
        ] }]);
        let o = parse(&config);
        assert!(o.model.is_none());
        assert_eq!(o.effort.unwrap().options.iter().map(|c| c.value.as_str()).collect::<Vec<_>>(), ["medium", "high"]);
        assert_eq!(parse(&Value::Null), AgentOptions::default());
        assert_eq!(parse(&json!([{ "id": "model", "type": "boolean", "currentValue": true }])), AgentOptions::default());
    }

    #[test]
    fn errors_carry_the_adapters_last_log_lines() {
        assert_eq!(with_log("Lỗi".into(), &[]), "Lỗi");
        assert_eq!(with_log("Lỗi".into(), &["  ".into(), "spawn claude ENOENT".into()]), "Lỗi\n\nLog của adapter:\nspawn claude ENOENT");
        let missing = with_log("Lỗi".into(), &["claude auth status failed: Claude native binary not found for win32-x64.".into()]);
        assert!(missing.contains("không tìm thấy claude.exe"), "{missing}");
    }

    #[test]
    fn probe_errors_keep_their_code_and_hand_the_log_to_the_ui() {
        let error = app_err!("agents.probeTimeout", "{agent} không trả lời kịp.", agent = "Claude");
        assert_eq!(with_adapter_log(error.clone(), &[]), error);
        let logged = with_adapter_log(error, &["  ".into(), "Claude native binary not found".into()]);
        assert_eq!(logged.code, "agents.probeTimeout");
        assert_eq!(logged.params["log"], "Claude native binary not found");
        assert_eq!(logged.params["hint"], "claudeExe");
        assert!(logged.message.starts_with("Claude không trả lời kịp.\n\nAdapter Claude"), "{}", logged.message);
    }

    #[test]
    fn headless_flags_per_agent() {
        let p = |m: Option<&str>, e: Option<&str>| SessionPrefs { model: m.map(String::from), effort: e.map(String::from) };
        assert!(headless_flags(AgentKind::Claude, &p(Some("default"), Some("default"))).is_empty());
        assert_eq!(headless_flags(AgentKind::Claude, &p(Some("opus"), Some("high"))), ["--model", "opus", "--effort", "high"]);
        assert_eq!(headless_flags(AgentKind::Codex, &p(Some("gpt-5-codex/high"), None)), ["-m", "gpt-5-codex", "-c", "model_reasoning_effort=\"high\""]);
        assert_eq!(headless_flags(AgentKind::Codex, &p(None, Some("low"))), ["-c", "model_reasoning_effort=\"low\""]);
        assert!(headless_flags(AgentKind::Gemini, &p(Some("x"), None)).is_empty());
    }

    struct Quiet;
    impl ClientHandler for Quiet {
        fn on_notification(&self, _: &str, _: Value) {}
        fn on_request(&self, method: String, _: Value) -> HandlerFuture { Box::pin(async move { Err(method_not_found(&method)) }) }
        fn on_closed(&self) {}
    }

    /// Commit messages of Gemini and Kiro: the text is kept and no tool is ever allowed.
    #[tokio::test]
    async fn read_only_refuses_every_permission_and_keeps_the_text() {
        let h = ReadOnly::default();
        for part in ["feat: ", "add x"] {
            h.on_notification("session/update", json!({"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":part}}}));
        }
        h.on_notification("session/update", json!({"update":{"sessionUpdate":"agent_thought_chunk","content":{"type":"text","text":"hmm"}}}));
        assert_eq!(*h.0.lock().unwrap(), "feat: add x");
        let ask = |options: Value| h.on_request("session/request_permission".into(), json!({"options": options}));
        let picked = ask(json!([{"optionId":"ok","kind":"allow_once"},{"optionId":"no","kind":"reject_once"}])).await.unwrap();
        assert_eq!(picked, json!({"outcome":{"outcome":"selected","optionId":"no"}}));
        assert_eq!(ask(json!([{"optionId":"ok","kind":"allow_always"}])).await.unwrap(), json!({"outcome":{"outcome":"cancelled"}}));
        assert!(h.on_request("fs/write_text_file".into(), json!({"path": "a", "content": "x"})).await.is_err());
        assert!(h.on_request("terminal/create".into(), json!({"command": "rm"})).await.is_err());
        let dir = std::env::temp_dir().join(format!("tg-ro-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "hi\n").unwrap();
        let reader = ReadOnly(Default::default(), crate::acp::handlers::Sandbox::new(&dir).ok());
        let read = reader.on_request("fs/read_text_file".into(), json!({"path": dir.join("a.txt")})).await.unwrap();
        assert_eq!(read["content"], "hi\n");
        assert!(reader.on_request("fs/write_text_file".into(), json!({"path": dir.join("a.txt"), "content": "x"})).await.is_err());
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "hi\n");
    }

    #[tokio::test]
    async fn apply_sets_model_then_effort_and_reports_what_is_missing() {
        let (reader, writer, log) = fake::spawn_with_config(claude_like(), vec![]);
        let client = AcpClient::start(reader, writer, Arc::new(Quiet));
        client.initialize().await.unwrap();
        let id = client.new_session(std::path::Path::new("/tmp"), json!([])).await.unwrap();
        let notes = apply(&client, &id, &SessionPrefs { model: Some("opus".into()), effort: Some("high".into()) }).await;
        assert!(notes.is_empty(), "{notes:?}");
        let sets: Vec<(String, String)> = log.lock().unwrap().iter().filter(|m| m["method"] == "session/set_config_option")
            .map(|m| (m["params"]["configId"].as_str().unwrap().into(), m["params"]["value"].as_str().unwrap().into())).collect();
        assert_eq!(sets, [("model".to_string(), "opus".to_string()), ("effort".to_string(), "high".to_string())]);
        assert_eq!(parse(&client.config_options()).model.unwrap().current, "opus");
        // Unknown value: nothing sent, a note instead. Same value: nothing sent.
        let notes = apply(&client, &id, &SessionPrefs { model: Some("gpt-9".into()), effort: Some("high".into()) }).await;
        assert_eq!(notes.len(), 1, "{notes:?}");
        assert_eq!(notes[0].code, "task.noteChoiceMissing");
        assert_eq!(notes[0].message, "Không có lựa chọn “gpt-9”, dùng “opus”.");
        assert_eq!(log.lock().unwrap().iter().filter(|m| m["method"] == "session/set_config_option").count(), 2);
    }

    #[tokio::test]
    async fn models_of_a_kiro_like_agent_become_the_model_select_and_change_with_set_model() {
        let models = json!({ "currentModelId": "auto", "availableModels": [
            { "modelId": "auto", "name": "Auto", "description": "Kiro chọn" },
            { "modelId": "claude-sonnet-4.5", "name": "Claude Sonnet 4.5" },
        ] });
        let (reader, writer, log) = fake::spawn_with_models(models, vec![]);
        let client = AcpClient::start(reader, writer, Arc::new(Quiet));
        client.initialize().await.unwrap();
        let id = client.new_session(std::path::Path::new("/tmp"), json!([])).await.unwrap();
        let model = parse(&client.config_options()).model.expect("model select from `models`");
        assert_eq!(model.current, "auto");
        assert_eq!(model.options.iter().map(|o| o.value.as_str()).collect::<Vec<_>>(), ["auto", "claude-sonnet-4.5"]);
        assert_eq!(model.options[0].description.as_deref(), Some("Kiro chọn"));
        let notes = apply(&client, &id, &SessionPrefs { model: Some("claude-sonnet-4.5".into()), effort: None }).await;
        assert!(notes.is_empty(), "{notes:?}");
        let sent: Vec<Value> = log.lock().unwrap().iter().filter(|m| m["method"] == "session/set_model").cloned().collect();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0]["params"], json!({ "sessionId": id, "modelId": "claude-sonnet-4.5" }));
        assert!(!log.lock().unwrap().iter().any(|m| m["method"] == "session/set_config_option"));
        assert_eq!(parse(&client.config_options()).model.unwrap().current, "claude-sonnet-4.5");
    }

    /// Reads what the real Claude adapter offers, without prompting (no tokens):
    /// `TG_LIVE_ACP=1 cargo test live_claude_config_options -- --ignored --nocapture`
    /// (`TG_LIVE_AGENT=codex` or `kiro` for those agents).
    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn live_claude_config_options() {
        if std::env::var("TG_LIVE_ACP").is_err() { return; }
        let agent = match std::env::var("TG_LIVE_AGENT").as_deref() {
            Ok("codex") => AgentKind::Codex,
            Ok("kiro") => AgentKind::Kiro,
            _ => AgentKind::Claude,
        };
        let options = options_for(agent, None, &[], &[]).await.unwrap();
        eprintln!("{}", serde_json::to_string_pretty(&options).unwrap());
        assert!(options.model.is_some_and(|m| m.options.len() > 1), "phải có danh sách model");
    }
}
