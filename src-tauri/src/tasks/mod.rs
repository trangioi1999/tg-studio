//! Tauri boundary and process lifetime for ACP tasks. Session routing stays UI-independent.

pub(crate) mod bridge_env;
pub(crate) mod changes;
pub(crate) mod cleanup;
pub(crate) mod delegate;
pub(crate) mod headless;
pub(crate) mod session;
pub(crate) mod warm;

use bridge_env::{bridge_enabled, bridge_server, ChildSpec, TaskEnv};
use changes::stored_worktree;
use crate::AppError;
#[cfg(test)]
use cleanup::delete_runs_inner;

use std::{collections::HashMap, path::{Path, PathBuf}, process::Stdio, sync::{Arc, Mutex}, time::Duration};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};
use tokio::{io::{AsyncBufReadExt, BufReader}, process::Child, sync::oneshot};
use crate::{acp::{client::AcpClient, claude_conn::ClaudeConn, conn::AgentConn}, tasks::session::{Approval, TaskSession, EventSink, RuleMemory}, agents::adapters::{AgentKind, setup_timeout}, workspace::diff::{self, FileDiff}, system::env, integrations::bridge::{self, BridgeHub, ToolEnv}, integrations::mcp::{self, McpServer}, agents::options::{self, SessionPrefs}, tasks::headless::{AgentEvent, Runs}, store::{NewRun, Store}, workspace::files, workspace::worktree::{self, Worktree}};

#[derive(Default)]
pub struct TaskRuns(Mutex<HashMap<String, Arc<TaskSession>>>);

impl TaskRuns {
    /// The agent is working on a turn, not just waiting for the next message.
    fn busy(&self, run_id: &str) -> Result<bool, AppError> {
        Ok(self.0.lock().map_err(|_| sessions_unreadable())?.get(run_id).is_some_and(|s| s.is_busy()))
    }

    /// Some agent is writing in this folder now (every direct run of a repo works in the repo
    /// itself; pipeline steps share a draft).
    fn writing_in(&self, dir: &Path) -> Result<bool, AppError> {
        let wanted = dunce::canonicalize(dir).ok();
        let same = |p: &Path| p == dir || (wanted.is_some() && dunce::canonicalize(p).ok() == wanted);
        Ok(self.0.lock().map_err(|_| sessions_unreadable())?.values().any(|s| s.is_busy() && same(s.root())))
    }

    /// Runs `f` with these folders locked, once no agent writes in the ones that carry a
    /// message, and (with `own`) once this run is not busy. Checked under the lock, so the
    /// check and the change it allows are one step for every other review or commit.
    /// A folder without a message is only locked: its writer does not matter to `f`.
    pub(crate) fn quiet_in<T, E: Into<AppError>>(&self, own: Option<(&str, Busy)>, dirs: &[(&Path, Option<Busy>)], f: impl FnOnce() -> Result<T, E>) -> Result<T, AppError> {
        let paths: Vec<&Path> = dirs.iter().map(|(d, _)| *d).collect();
        diff::exclusive_in(&paths, || {
            if let Some((id, why)) = own {
                if self.busy(id)? { return Err(why()); }
            }
            for (dir, why) in dirs {
                if let Some(why) = why {
                    if self.writing_in(dir)? { return Err(why()); }
                }
            }
            f().map_err(Into::into)
        })
    }
}

/// Why `quiet_in` refuses: the error shown when the run or folder is busy.
pub(crate) type Busy = fn() -> AppError;

/// The canonical path of a repository could not be read.
pub(crate) fn repo_unreadable(e: impl std::fmt::Display) -> AppError { app_err!("task.repoUnreadable", "Không mở được kho Git: {detail}", detail = e) }

/// A message came while the agent still works on the last one.
pub(crate) fn agent_busy() -> AppError { app_err!("task.agentBusy", "Agent đang chạy. Hãy chờ hoặc dừng trước.") }

/// The lock over open sessions is poisoned.
pub(crate) fn sessions_unreadable() -> AppError { app_err!("task.sessionsUnreadable", "Không đọc được phiên ACP.") }

/// Marks the session at work, under its folder's lock: a review or commit running there
/// finishes first, and one that starts after sees the agent busy. False if it already works.
pub(crate) fn start_turn(session: &TaskSession) -> bool {
    diff::exclusive_in(&[session.root()], || session.claim_turn())
}

/// Where the next message of each open session goes.
#[derive(Default)]
pub struct SessionInboxes(Mutex<HashMap<String, tokio::sync::mpsc::UnboundedSender<String>>>);

struct AppSink(AppHandle);
impl EventSink for AppSink {
    fn emit(&self, ev: AgentEvent) { headless::publish(&self.0, ev); }
    fn child_run(&self, id: &str, parent: &str, agent: AgentKind, title: &str) {
        if let Err(e) = self.0.state::<Store>().insert_child_run(id, parent, agent, title, crate::system::clock::now_ms()) { eprintln!("Không lưu được subagent: {e}"); }
    }
    fn child_finished(&self, id: &str, status: &str) {
        let code = (status == "done").then_some(0);
        if let Err(e) = self.0.state::<Store>().finish_run(id, status, code, crate::system::clock::now_ms()) { eprintln!("Không lưu được subagent: {e}"); }
    }
}
struct RepoRules { app: AppHandle, repo: String, agent: AgentKind }
impl RuleMemory for RepoRules {
    fn rules(&self) -> Result<Vec<String>, String> {
        self.app.state::<Store>().rules_for(&self.repo, self.agent).map_err(|e| format!("Không đọc được quy tắc: {e}"))
    }
    fn add(&self, rule: &str) -> Result<(), String> {
        self.app.state::<Store>().add_rule(&self.repo, self.agent, rule).map_err(|e| format!("Không lưu được quy tắc: {e}"))
    }
}

// Validate and spawn before inserting anything. A failed spawn leaves no run or worktree.
/// `reuse`: run in an existing worktree (a later pipeline step); it is never removed here.
/// Where a new task works: the user's folder, or a draft (worktree) from a branch (`None`: HEAD).
#[derive(Debug, Clone, PartialEq)]
pub enum Place { Direct, Draft(Option<String>), Snapshot(String) }

/// Claude runs as `claude -p` driven in-process (`ClaudeConn`) instead of through
/// claude-agent-acp, unless `TG_CLAUDE_ACP=1` brings the adapter back.
pub(crate) fn uses_native(agent: AgentKind) -> bool {
    agent == AgentKind::Claude && std::env::var("TG_CLAUDE_ACP").as_deref() != Ok("1")
}

/// Where a task works. A delegated agent (`child`: its snapshot, or `None` in place) follows
/// its parent. A question works in place when the CLI itself blocks writing (Claude's `plan`
/// mode, on top of the app refusing every request), so it can switch to Sửa code in the same
/// session; to any other agent it runs in a throwaway draft.
fn place_for(agent: AgentKind, approval: Approval, place: Option<&str>, base: Option<String>, child: Option<Option<String>>) -> Result<Place, AppError> {
    Ok(match (child, approval, place) {
        (Some(Some(snapshot)), _, _) => Place::Snapshot(snapshot),
        (Some(None), _, _) => Place::Direct,
        (None, Approval::Deny, _) if uses_native(agent) => Place::Direct,
        (None, Approval::Deny, _) => Place::Draft(None),
        (None, _, Some("draft")) => Place::Draft(base.filter(|b| !b.is_empty())),
        (None, _, Some("direct")) => Place::Direct,
        (None, _, None) => Place::Draft(None),
        (None, _, Some(other)) => return Err(app_err!("task.invalidPlace", "Nơi làm việc không hợp lệ: {place}", place = other)),
    })
}

/// A program to start for an agent, with the variables of its account and proxy.
#[derive(Debug, Clone)]
pub(crate) struct Cmd {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    /// Inherited variables removed for this account (`accounts::launch::Launch::unset`).
    pub unset: Vec<String>,
}
impl From<(PathBuf, Vec<String>)> for Cmd {
    fn from((program, args): (PathBuf, Vec<String>)) -> Self { Cmd { program, args, env: vec![], unset: vec![] } }
}

/// Every run whose process is alive: task sessions, headless runs and their live sessions.
pub(crate) fn live_run_ids(app: &AppHandle) -> Vec<String> {
    let mut ids: Vec<String> = app.state::<TaskRuns>().0.lock().map(|m| m.keys().cloned().collect()).unwrap_or_default();
    ids.extend(app.state::<Runs>().0.lock().map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default());
    ids.extend(app.state::<headless::HeadlessSessions>().0.lock().map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default());
    ids.sort();
    ids.dedup();
    ids
}

/// The account a run starts as: the one asked for, else the one of the run it continues
/// (its CLI session lives in that account's folder); None: the agent's active account.
pub(crate) fn chosen_account<'a>(asked: Option<&'a str>, run_account: Option<&'a str>) -> Option<&'a str> {
    asked.or(run_account)
}

/// What the run's log says about its account: gone (the default is used), or secrets missing.
pub(crate) fn launch_notes(account: &crate::accounts::launch::Launch) -> Vec<AppError> {
    let mut notes = Vec::new();
    if account.fallback { notes.push(app_err!("accounts.noteFallbackDefault", "Tài khoản của cuộc trò chuyện này không còn. Dùng tài khoản mặc định.")); }
    if !account.missing.is_empty() { notes.push(app_err!("accounts.noteSecretMissing", "Keychain không còn {keys} của tài khoản này. Mở Cài đặt › Tài khoản để nhập lại.", keys = account.missing.join(", "))); }
    notes
}

/// An ACP adapter (claude-agent-acp, `TG_CLAUDE_ACP=1`) takes no `--settings`: an account that
/// needs one (a gateway, settings items) would run as the plain login without a word.
pub(crate) fn acp_account(native: bool, account: &crate::accounts::launch::Launch) -> Result<(), AppError> {
    if native || account.settings.is_none() { return Ok(()); }
    Err(app_err!("accounts.acpNoSettings", "Tài khoản này cần chạy Claude trực tiếp (`claude -p`); adapter ACP (TG_CLAUDE_ACP=1) không áp được cấu hình của nó. Bỏ TG_CLAUDE_ACP hoặc chọn tài khoản khác."))
}

/// Files a run's process reads while it runs, removed when the run ends: the MCP config and
/// the account's `--settings` (its own launch, or the warm session's it took).
pub(crate) struct RunFiles {
    pub mcp: Option<mcp::ConfigFile>,
    pub account: crate::accounts::launch::Launch,
    #[allow(dead_code)] // held for its Drop (the `--settings` file)
    pub warm_account: Option<crate::accounts::launch::Launch>,
}

/// The `started` event of a run, naming the account the core picked when it is not the default.
pub(crate) fn started_event(id: &str, agent: AgentKind, line: String, parent: Option<&str>, account: &str) -> AgentEvent {
    let mut started = AgentEvent::new(id, agent, "started");
    started.line = Some(line);
    let mut data = serde_json::Map::new();
    if let Some(parent) = parent { data.insert("parent".into(), json!(parent)); }
    if account != crate::accounts::DEFAULT { data.insert("account".into(), json!(account)); }
    if !data.is_empty() { started.data = Some(serde_json::Value::Object(data)); }
    started
}

/// The ACP adapter process (or `claude -p`), with piped stdio, started in `dir`.
pub(crate) fn spawn_adapter(command: &Cmd, dir: &Path) -> Result<Child, AppError> {
    let mut process = env::command(&command.program);
    for key in &command.unset { process.env_remove(key); }
    process.args(&command.args).envs(command.env.iter().map(|(k, v)| (k, v))).current_dir(dir)
        .env("PATH", env::login_path()).stdin(Stdio::piped()).stdout(Stdio::piped())
        .stderr(Stdio::piped()).kill_on_drop(true);
    env::isolate(&mut process);
    // `CLAUDE_CODE_EXECUTABLE` is for claude-agent-acp; `claude` itself needs nothing.
    if !is_claude_cli(&command.program) { env::adapter_env(&mut process); }
    process.spawn().map_err(|e| app_err!("task.spawnFailed", "Không chạy được {program}: {detail}", program = command.program.display(), detail = e))
}

fn is_claude_cli(program: &Path) -> bool {
    Path::new(&program.to_string_lossy().replace('\\', "/")).file_stem().is_some_and(|s| s.eq_ignore_ascii_case("claude"))
}

/// What a `claude -p` task launches with, besides its arguments: the MCP config file (alive
/// until the run ends) and the tg-bridge token it names (bound once the run exists). The
/// token is released if the run never takes it.
pub(crate) struct NativeLaunch { pub file: Option<mcp::ConfigFile>, token: Option<String>, hub: Arc<BridgeHub> }

impl NativeLaunch {
    pub fn take_token(&mut self) -> Option<String> { self.token.take() }
}

impl Drop for NativeLaunch {
    fn drop(&mut self) { if let Some(t) = self.token.take() { self.hub.unregister(&t); } }
}

/// The user's MCP servers and tg-bridge (reserved, `child`: without the tools to delegate),
/// written to a private config file for `claude --mcp-config`. Problems that only cost
/// tg-bridge come back as notes.
pub(crate) async fn native_launch(hub: Arc<BridgeHub>, mut servers: Vec<McpServer>, bridge_on: bool, child: bool, dir: &Path, notes: &mut Vec<AppError>) -> Result<NativeLaunch, AppError> {
    let mut launch = NativeLaunch { file: None, token: None, hub: hub.clone() };
    if bridge_on {
        match (hub.address().await, bridge::executable()) {
            (Ok(addr), Some(exe)) => {
                let t = hub.reserve();
                servers.push(bridge_server(AgentKind::Claude, exe, addr, t.clone(), child));
                launch.token = Some(t);
            }
            (Err(e), _) => notes.push(bridge_failed(e)),
            (_, None) => notes.push(bridge_no_exe()),
        }
    }
    launch.file = mcp::ConfigFile::write(&servers, dir)?;
    Ok(launch)
}

/// `claude -p` with these settings (`AgentKind::native_args`); effort goes right after `-p`.
pub(crate) fn native_command(approval: Approval, resume: Option<&str>, mcp_config: Option<&Path>, prefs: &SessionPrefs, account: &crate::accounts::launch::Launch) -> Result<Cmd, AppError> {
    let program = env::which(AgentKind::Claude.binary()).ok_or_else(|| app_err!("task.claudeMissing", "Không tìm thấy `claude` trong PATH."))?;
    let mut args = AgentKind::Claude.native_args(approval, resume, mcp_config, prefs.model.as_deref(), account.settings.as_ref().map(|f| f.path()))
        .expect("Claude có lệnh chạy trực tiếp");
    if let Some(effort) = prefs.effort.as_deref().filter(|e| !e.is_empty() && *e != "default") {
        args.splice(1..1, ["--effort".to_string(), effort.to_string()]);
    }
    let mut env = account.env.clone();
    // Claude Code's tool search: MCP tool schemas (tg-bridge, the user's servers) load only
    // when the model looks for them, instead of riding along on every request. An explicit
    // ENABLE_TOOL_SEARCH, in the account or in TG Studio's own environment, wins.
    if std::env::var_os(TOOL_SEARCH_ENV).is_none() && !env.iter().any(|(k, _)| k == TOOL_SEARCH_ENV) {
        env.push((TOOL_SEARCH_ENV.to_string(), "true".to_string()));
    }
    Ok(Cmd { program, args, env, unset: account.unset.clone() })
}

const TOOL_SEARCH_ENV: &str = "ENABLE_TOOL_SEARCH";

/// Whether a new task may take a session opened ahead of time. A warm `claude -p` was opened
/// asking (Hỏi trước) and without `--effort`: Chỉ hỏi must start in `plan` on the command line
/// (a mode change on claim is not acknowledged), and an effort pick needs its own launch.
fn warm_fits(native: bool, approval: Approval, prefs: &SessionPrefs) -> bool {
    !native || (approval != Approval::Deny && prefs.effort.as_deref().is_none_or(|e| e.is_empty() || e == "default"))
}

/// Claude may refuse `--resume` of a conversation even when its file is there (corrupt, from
/// another version): it prints an error `result` and exits. `Some(why)`: the launch is dead
/// and the run should go on in a new one. Any other failure is left to `drive_session`.
/// It may answer `initialize` first, so the session id (or that error) is awaited too.
async fn refused_resume(conn: &ClaudeConn) -> Option<String> {
    if conn.initialize().await.is_err() { return conn.startup_error(); }
    match conn.session_id().await { Ok(_) => None, Err(_) => conn.startup_error() }
}

/// An agent's stderr lines as the run's `stderr` events.
/// A line TG Studio writes in a run's log (shown like stderr). `line` is the Vietnamese sentence,
/// saved like the CLI's log; a coded note also carries `data: { code, params }` so the UI can
/// draw it in its language (`err.<code>`). Plain text (code `unknown`) has no `data`.
pub(crate) fn note_event(run_id: &str, agent: AgentKind, note: AppError) -> AgentEvent {
    let mut event = AgentEvent::new(run_id, agent, "stderr");
    if note.code != AppError::UNKNOWN { event.data = Some(json!({ "code": note.code, "params": note.params })); }
    event.line = Some(note.message);
    event
}

pub(crate) fn bridge_failed(e: impl std::fmt::Display) -> AppError {
    app_err!("task.noteBridgeFailed", "tg-bridge không bật được: {detail}", detail = e)
}
pub(crate) fn bridge_no_exe() -> AppError {
    app_err!("task.noteBridgeNoExe", "tg-bridge không bật được: không xác định được đường dẫn của app.")
}
pub(crate) fn mcp_skipped(names: &[String]) -> AppError {
    app_err!("task.noteMcpSkipped", "Bỏ qua MCP server {names} vì agent không báo hỗ trợ kết nối http.", names = names.join(", "))
}
pub(crate) fn mode_failed(agent: AgentKind, e: impl std::fmt::Display) -> AppError {
    app_err!("task.noteModeFailed", "Không đổi được chế độ của {agent}: {detail}", agent = agent.display_name(), detail = e)
}
fn resume_refused(why: impl std::fmt::Display) -> AppError {
    app_err!("task.noteResumeRefused", "{detail} Mở phiên mới và gửi kèm tóm tắt.", detail = why)
}

fn relay_stderr(stderr: tokio::process::ChildStderr, sink: Arc<AppSink>, run_id: String, agent: AgentKind) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let mut event = AgentEvent::new(&run_id, agent, "stderr");
            event.line = Some(line);
            sink.emit(event);
        }
    })
}

/// Where the app keeps private files (MCP configs): its data folder, else the temp folder.
pub(crate) fn private_dir(app: &AppHandle) -> PathBuf {
    app.path().app_data_dir().ok().filter(|d| std::fs::create_dir_all(d).is_ok()).unwrap_or_else(std::env::temp_dir)
}

/// The session's mode changes (`set_approval`) reach the connection: Claude switches its
/// permission mode; ACP does nothing. Weak: the connection already holds the session.
pub(crate) fn follow_mode(session: &TaskSession, client: &Arc<dyn AgentConn>) {
    let conn = Arc::downgrade(client);
    session.set_mode_hook(Arc::new(move |approval| conn.upgrade().map_or(Ok(()), |c| c.set_mode(approval))));
    let conn = Arc::downgrade(client);
    session.set_context_hook(Arc::new(move || { if let Some(c) = conn.upgrade() { c.refresh_context(); } }));
}

/// How a task gets its adapter: start one, or take a session opened ahead of time.
/// `Warm` keeps the command: an adapter that died while waiting is replaced by a fresh one.
enum Adapter { Spawn(Cmd), Warm(Box<crate::tasks::warm::Warm>, Cmd) }

/// Only eligible direct runs can claim a session opened in their working directory.
async fn select_adapter(store: &Store, pool: &warm::WarmPool, agent: AgentKind, place: &Place,
    cwd: Result<PathBuf, AppError>, eligible: bool, child: bool, command: Cmd, account: &crate::accounts::launch::Launch) -> Adapter {
    if let (Place::Direct, true, Ok(cwd)) = (place, eligible, cwd) {
        let key = warm::key_for(store, agent, &cwd, account);
        // tools/list is fixed at agent start: a warm bridge advertises parent-only tools.
        // Children may reuse a warm session only when its bridge is disabled.
        if child && key.bridge { return Adapter::Spawn(command); }
        if let Some(warm) = pool.take(&key).await {
            return Adapter::Warm(Box::new(warm), command);
        }
    }
    Adapter::Spawn(command)
}

#[cfg(test)]
async fn prepare(store: &Store, agent: AgentKind, prompt: &str, repo: &Path, adapter: Adapter, group: Option<&str>, reuse: Option<Worktree>, place: Place) -> Result<(String, Worktree, Child, Option<crate::tasks::warm::Claimed>), AppError> {
    prepare_with(store, agent, prompt, repo, adapter, group, reuse, place, None, None).await
}

/// The project's setup script, run in a new draft before its agent starts.
pub(super) struct Setup<'a> {
    pub command: &'a str,
    pub sink: Arc<dyn EventSink>,
    /// Where `stop_agent` finds the run while the script runs.
    pub stops: &'a Runs,
}

/// The last lines of a script's output, for the run's log.
fn output_tail(output: &str) -> String {
    let lines: Vec<&str> = output.trim_end().lines().collect();
    lines[lines.len().saturating_sub(40)..].join("\n")
}

/// Runs the setup script of a draft whose run is already saved. Err: the run has ended
/// (failed or stopped) and its exit event is sent.
async fn setup_draft(store: &Store, id: &str, agent: AgentKind, repo: &Path, wt: &Worktree, setup: Setup<'_>) -> Result<(), AppError> {
    let note = |text: AppError| setup.sink.emit(note_event(id, agent, text));
    note(app_err!("task.noteSetupRunning", "Đang chuẩn bị bản nháp: {command}", command = setup.command.trim()));
    let (tx, rx) = oneshot::channel();
    setup.stops.0.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_owned(), tx);
    let result = tokio::select! {
        r = crate::workspace::hooks::run_setup(repo, &wt.path, setup.command) => Some(r),
        _ = rx => None,
    };
    setup.stops.0.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    let end = |status: &str, error: AppError| {
        note(error.clone());
        if let Err(e) = store.finish_run(id, status, None, crate::system::clock::now_ms()) { eprintln!("Không lưu được trạng thái lượt chạy: {e}"); }
        let mut event = AgentEvent::new(id, agent, "exit");
        event.data = Some(json!({ "status": status }));
        setup.sink.emit(event);
        Err(error)
    };
    match result {
        None => end("stopped", app_err!("task.setupStopped", "Đã dừng khi đang chuẩn bị bản nháp.")),
        Some(Ok(r)) if r.code == Some(0) => {
            note(app_err!("task.noteSetupDone", "Đã chuẩn bị bản nháp ({seconds} s).", seconds = r.duration_ms / 1000));
            Ok(())
        }
        Some(Ok(r)) => {
            if !r.output.trim().is_empty() { note(output_tail(&r.output).into()); }
            end("failed", match r.code {
                Some(code) => app_err!("task.setupFailed", "Script chuẩn bị hỏng (mã {code}). Sửa script ở Thiết lập dự án rồi gửi lại.", code = code),
                None => app_err!("task.setupKilled", "Script chuẩn bị hỏng (bị dừng). Sửa script ở Thiết lập dự án rồi gửi lại."),
            })
        }
        Some(Err(e)) => end("failed", app_err!("task.setupError", "Không chạy được script chuẩn bị: {detail}", detail = e)),
    }
}

/// `spawn_in`: start the process in this subfolder of the worktree (`claude -p`, whose
/// working directory is its session's); an ACP adapter gets its folder in `session/new`.
#[allow(clippy::too_many_arguments)]
async fn prepare_with(store: &Store, agent: AgentKind, prompt: &str, repo: &Path, adapter: Adapter, group: Option<&str>, reuse: Option<Worktree>, place: Place, setup: Option<Setup<'_>>, spawn_in: Option<&str>) -> Result<(String, Worktree, Child, Option<crate::tasks::warm::Claimed>), AppError> {
    let id = uuid::Uuid::new_v4().to_string();
    // Only a new draft lacks the user's ignored files (.env, local settings).
    let setup = setup.filter(|s| reuse.is_none() && matches!(place, Place::Draft(_)) && !s.command.trim().is_empty());
    let agent_name = serde_json::to_value(agent).unwrap();
    let shared = reuse.is_some();
    let made = (|| -> Result<Worktree, AppError> { match (reuse, place) {
        (Some(wt), _) => Ok(wt),
        (None, Place::Direct) => Ok(worktree::direct(repo, &id)?),
        (None, Place::Draft(base)) => {
            if let Some(b) = &base {
                if !worktree::branches(repo)?.iter().any(|x| x == b) { return Err(app_err!("task.branchMissing", "Không tìm thấy nhánh {branch}.", branch = b)); }
            }
            Ok(worktree::create_at(repo, agent_name.as_str().unwrap(), prompt, &id, base.as_deref())?)
        }
        // A delegated agent: a draft from a snapshot of its parent's folder.
        (None, Place::Snapshot(commit)) => Ok(worktree::create_at(repo, agent_name.as_str().unwrap(), prompt, &id, Some(&commit))?),
    } })();
    let wt = match made {
        Ok(wt) => wt,
        Err(e) => {
            if let Adapter::Warm(warm, _) = adapter { warm.close_later(); }
            return Err(e);
        }
    };
    let cleanup = |wt: &Worktree| if shared { Ok(()) } else { worktree::remove(repo, wt, true) };
    let new_run = NewRun { id: &id, agent, prompt, cwd: &wt.path.to_string_lossy(), started_at: crate::system::clock::now_ms() };
    let saved_early = setup.is_some();
    if let Some(setup) = setup {
        // Saved first: the script's lines belong to the run, and a stop must find it.
        if let Err(e) = store.insert_run_with_worktree(&new_run, &repo.to_string_lossy(), &wt, group) {
            return Err(with_cleanup(run_not_saved(e), cleanup(&wt)));
        }
        setup_draft(store, &id, agent, repo, &wt, setup).await?;
    }
    let adapter = match adapter {
        Adapter::Warm(warm, command) => {
            let (mut child, claimed) = warm.into_parts();
            if !claimed.late.is_closed() && matches!(child.try_wait(), Ok(None)) {
                Ok((child, claimed))
            } else {
                // It died while the run was being prepared: this run opens its own.
                terminate_adapter(&mut child, claimed.pid).await;
                claimed.release();
                Err(command)
            }
        }
        Adapter::Spawn(command) => Err(command),
    };
    let (mut child, warm) = match adapter {
        Ok((child, claimed)) => (child, Some(claimed)),
        Err(command) => match spawn_adapter(&command, &env::scoped_dir(&wt.path, spawn_in).unwrap_or_else(|_| wt.path.clone())) {
            Ok(child) => (child, None),
            Err(e) if saved_early => {
                // The run and its prepared draft stay, as for any failed run.
                let _ = store.finish_run(&id, "failed", None, crate::system::clock::now_ms());
                return Err(e);
            }
            Err(e) => return Err(with_cleanup(e, cleanup(&wt))),
        },
    };
    let pid = warm.as_ref().and_then(|w| w.pid).or(child.id());
    if let Some(pid) = pid { crate::system::resources::register(pid, crate::system::resources::Owner::Run(id.clone())); }
    let saved = if saved_early { Ok(()) } else { store.insert_run_with_worktree(&new_run, &repo.to_string_lossy(), &wt, group) };
    if let Err(e) = saved {
        let pid = warm.as_ref().and_then(|w| w.pid).or(child.id());
        terminate_adapter(&mut child, pid).await;
        if let Some(warm) = warm { warm.release(); }
        return Err(with_cleanup(run_not_saved(e), cleanup(&wt)));
    }
    Ok((id, wt, child, warm))
}

fn run_not_saved(e: impl std::fmt::Display) -> AppError { app_err!("task.runNotSaved", "Không lưu được lượt chạy: {detail}", detail = e) }

/// Adds why the new draft could not be removed after a failed start to the error's message
/// (the log and diagnostics); the translated text keeps the main error only.
fn with_cleanup(mut error: AppError, cleanup: Result<(), impl std::fmt::Display>) -> AppError {
    if let Err(e) = cleanup { error.message = format!("{}; {e}", error.message); }
    error
}

// npx is a wrapper: its adapter descendants must stop along with the run.
pub(crate) async fn terminate_adapter(child: &mut Child, pid: Option<u32>) {
    if let Some(pid) = pid { env::kill_tree(pid).await; }
    let _ = child.kill().await;
    let _ = child.wait().await;
    if let Some(pid) = pid { crate::system::resources::unregister(pid); }
}

fn turn_outcome(result: &Value) -> (&'static str, Option<String>) {
    match result["stopReason"].as_str() {
        Some("cancelled") => ("stopped", None),
        Some("max_tokens") => ("failed", Some("Agent dừng vì đã hết giới hạn độ dài trả lời.".into())),
        Some("max_turn_requests") => ("failed", Some("Agent dừng vì đã đạt giới hạn số bước trong một lượt.".into())),
        Some("refusal") => ("failed", Some("Agent từ chối thực hiện yêu cầu này.".into())),
        _ => ("done", None),
    }
}

/// How one agent session runs: its first prompt, and more if it stays open.
struct SessionPlan<'a> {
    cwd: &'a Path,
    prompt: String,
    /// Sent before the first prompt unless `resume` reopens the session.
    recap: Option<String>,
    servers: &'a [McpServer],
    resume: Option<String>,
    /// A session already opened ahead of time (`warm.rs`): no initialize or session/new.
    opened: Option<String>,
    /// `None`: the session ends after one turn (a pipeline step).
    next: Option<tokio::sync::mpsc::UnboundedReceiver<String>>,
    idle_limit: Duration,
    /// Model and effort picked in the composer, applied once the session is open.
    prefs: SessionPrefs,
    /// A reopened session is compacted (`/compact`, Claude) before the first prompt, so it
    /// and every later turn read a summary instead of the whole history.
    compact: bool,
}

/// Default for runs driven without the app's settings (tests, `drive`); live tasks read `system::idle`.
#[cfg(test)]
const IDLE_LIMIT: Duration = Duration::from_secs(crate::system::idle::DEFAULT_MINUTES as u64 * 60);

struct TurnEnd { status: &'static str, error: Option<String>, alive: bool }

async fn run_turn(client: &dyn AgentConn, session: &TaskSession, id: &str, prompt: &str, stop: &mut oneshot::Receiver<()>, dead: &mut std::pin::Pin<&mut impl std::future::Future<Output = ()>>) -> TurnEnd {
    session.reopen();
    let turn = client.prompt_turn(id, prompt);
    tokio::pin!(turn);
    tokio::select! {
        biased;
        _ = &mut *stop => {
            session.cancel_pending();
            let _ = client.cancel(id);
            let answered = tokio::time::timeout(Duration::from_secs(5), async {
                tokio::select! { result = &mut turn => Some(result), _ = dead.as_mut() => None }
            }).await;
            match answered {
                Ok(Some(Ok(result))) => { session.turn_finished(&result); TurnEnd { status: "stopped", error: None, alive: true } }
                _ => TurnEnd { status: "stopped", error: None, alive: false },
            }
        }
        result = &mut turn => match result {
            Ok(result) => {
                session.turn_finished(&result);
                let (status, error) = turn_outcome(&result);
                TurnEnd { status, error, alive: true }
            }
            Err(e) => TurnEnd { status: "failed", error: Some(format!("Phiên agent thất bại: {e}")), alive: true },
        },
        _ = dead.as_mut() => TurnEnd { status: "failed", error: Some(format!("{} đã dừng trước khi hoàn tất yêu cầu.", session.agent().display_name())), alive: false },
    }
}

/// One agent session from setup to the end. `next_stop` arms the stop signal for each
/// phase, since a stop during a turn only ends that turn. `on_opened` gets the session id,
/// `on_turn` each finished turn of a session that stays open.
async fn drive_session(client: &dyn AgentConn, session: &TaskSession, mut plan: SessionPlan<'_>, mut next_stop: impl FnMut() -> oneshot::Receiver<()>, mut on_opened: impl FnMut(&str), mut on_turn: impl FnMut(&TurnEnd), dead: impl std::future::Future<Output = ()>) -> (&'static str, Option<String>) {
    tokio::pin!(dead);
    let mut stop = next_stop();
    // A commit may be running in this folder; wait for it (at most a second or so).
    start_turn(session);
    let opened = plan.opened.take();
    let setup = async {
        if let Some(id) = opened { return Ok::<_, String>((id, false)); }
        let init = client.initialize().await?;
        let (mcp, skipped) = mcp::for_acp(plan.servers, session.agent(), &init);
        if !skipped.is_empty() {
            session.note(mcp_skipped(&skipped));
        }
        if let Some(previous) = plan.resume.as_deref().filter(|_| init["agentCapabilities"]["loadSession"] == true) {
            session.set_muted(true);
            let loaded = client.load_session(previous, plan.cwd, mcp.clone()).await;
            session.set_muted(false);
            match loaded {
                Ok(()) => return Ok::<_, String>((previous.to_string(), true)),
                Err(e) => session.note(resume_refused(e)),
            }
        }
        client.new_session(plan.cwd, mcp).await.map(|id| (id, false))
    };
    let (session_id, loaded) = tokio::select! {
        biased;
        _ = &mut stop => { session.finish().await; return ("stopped", None); }
        _ = dead.as_mut() => { session.finish().await; return ("failed", Some(format!("{} đã dừng khi đang khởi tạo.", session.agent().display_name()))); }
        result = setup => match result {
            Ok(opened) => opened,
            Err(e) => { session.finish().await; return ("failed", Some(e)); }
        }
    };
    on_opened(&session_id);
    if !plan.prefs.is_empty() {
        for note in options::apply(client, &session_id, &plan.prefs).await { session.note(note); }
    }
    if plan.compact && loaded {
        session.note(app_err!("task.noteCompacting", "Đang thu gọn phiên cũ trước khi gửi tin của bạn…"));
        let end = run_turn(client, session, &session_id, "/compact", &mut stop, &mut dead).await;
        if end.status == "stopped" || !end.alive {
            session.set_busy(false);
            session.finish().await;
            return (end.status, end.error);
        }
        if end.status == "failed" {
            session.note(app_err!("task.noteCompactFailed", "Không thu gọn được phiên cũ, gửi tiếp trên phiên đó. {detail}", detail = end.error.unwrap_or_default()));
        }
    }
    let mut prompt = match plan.recap.take().filter(|_| !loaded) {
        Some(recap) => format!("{recap}\n\n{}", plan.prompt),
        None => std::mem::take(&mut plan.prompt),
    };
    loop {
        let end = run_turn(client, session, &session_id, &prompt, &mut stop, &mut dead).await;
        session.set_busy(false);
        let Some(next) = plan.next.as_mut().filter(|_| end.alive) else {
            session.finish().await;
            return (end.status, end.error);
        };
        on_turn(&end);
        stop = next_stop();
        // The session has finished its work, so closing it now is a normal end.
        let closed = if end.status == "failed" { "failed" } else { "done" };
        prompt = tokio::select! {
            biased;
            _ = &mut stop => { session.finish().await; return (closed, None); }
            _ = dead.as_mut() => { session.finish().await; return (closed, None); }
            message = next.recv() => match message {
                Some(message) => message,
                None => { session.finish().await; return (closed, None); }
            },
            _ = tokio::time::sleep(plan.idle_limit) => { session.finish().await; return (closed, None); }
        };
        stop = next_stop();
    }
}

// No AppHandle or real adapter required to exercise cancellation and failure status.
#[cfg(test)]
async fn drive(client: &dyn AgentConn, session: &TaskSession, cwd: &Path, prompt: &str, servers: &[McpServer], stop: oneshot::Receiver<()>, dead: impl std::future::Future<Output = ()>) -> (&'static str, Option<String>) {
    let mut stop = Some(stop);
    let plan = SessionPlan { cwd, prompt: prompt.into(), recap: None, servers, resume: None, opened: None, next: None, idle_limit: IDLE_LIMIT, prefs: SessionPrefs::default(), compact: false };
    drive_session(client, session, plan, || stop.take().expect("một lượt chỉ có một tín hiệu dừng"), |_| {}, |_| {}, dead).await
}

#[tauri::command]
pub async fn start_task(app: AppHandle, agent: AgentKind, prompt: String, repo: String, group: Option<String>, reuse: Option<String>, single_turn: Option<bool>, recap: Option<String>, thread: Option<String>, scope: Option<String>, prefs: Option<SessionPrefs>, place: Option<String>, base: Option<String>, approval: Option<Approval>, fresh: Option<bool>, compact: Option<bool>, account: Option<String>) -> Result<String, AppError> {
    start_task_inner(app, TaskRequest { group, reuse, single_turn, recap, thread, scope, prefs, place, base, approval, fresh, compact, account, ..TaskRequest::new(agent, prompt, repo) }).await
}

/// What starting a task needs, from the UI (`start_task`) or from an agent delegating.
/// Named fields: many of them are optional strings, easy to pass in the wrong order.
pub(crate) struct TaskRequest {
    pub agent: AgentKind,
    pub prompt: String,
    pub repo: String,
    /// Runs started together in parallel mode.
    pub group: Option<String>,
    /// A later pipeline step: continue in this run's worktree.
    pub reuse: Option<String>,
    pub single_turn: Option<bool>,
    /// What a new session is told about the conversation it cannot reopen.
    pub recap: Option<String>,
    pub thread: Option<String>,
    pub scope: Option<String>,
    pub prefs: Option<SessionPrefs>,
    /// "direct" or "draft".
    pub place: Option<String>,
    /// The branch a draft starts from.
    pub base: Option<String>,
    pub approval: Option<Approval>,
    /// Set when another agent delegated this task.
    pub child: Option<ChildSpec>,
    /// Keep `reuse`'s folder but open a new session (told the `recap`) instead of reloading
    /// the old one, whose whole history the model would read again.
    pub fresh: Option<bool>,
    /// Reopen `reuse`'s session and compact it before the prompt (Claude's `/compact`).
    pub compact: Option<bool>,
    /// The account to run as (`accounts`); None: the run it continues, else the agent's active one.
    pub account: Option<String>,
}

impl TaskRequest {
    pub fn new(agent: AgentKind, prompt: String, repo: String) -> Self {
        Self { account: None, agent, prompt, repo, group: None, reuse: None, single_turn: None, recap: None, thread: None, scope: None, prefs: None, place: None, base: None, approval: None, child: None, fresh: None, compact: None }
    }
}

/// For an agent delegating through tg-bridge, whose errors stay plain text.
pub(crate) async fn start_task_with(app: AppHandle, request: TaskRequest) -> Result<String, String> {
    start_task_inner(app, request).await.map_err(String::from)
}

async fn start_task_inner(app: AppHandle, request: TaskRequest) -> Result<String, AppError> {
    let TaskRequest { agent, prompt, repo, group, reuse, single_turn, recap, thread, scope, prefs, place, base, approval, child, fresh, compact, account } = request;
    let approval = approval.unwrap_or_default();
    let single_turn = Some(single_turn.unwrap_or(false) || child.is_some());
    let (parent, child_done) = match child {
        Some(c) => (Some((c.parent, c.snapshot)), Some(c.done)),
        None => (None, None),
    };
    let place = place_for(agent, approval, place.as_deref(), base, parent.as_ref().map(|(_, s)| s.clone()))?;
    let native = uses_native(agent);
    let prefs = prefs.unwrap_or_default();
    if group.as_deref().is_some_and(|g| g.is_empty() || g.len() > 64 || !g.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')) {
        return Err(app_err!("task.invalidGroup", "Mã nhóm lượt chạy không hợp lệ."));
    }
    // Normalize the repository identity, including callers selecting a subdirectory.
    // A folder without Git works like in the CLIs: direct only, with a hidden repository for review.
    let in_repo = worktree::git(Path::new(&repo), &["rev-parse", "--show-toplevel"], None);
    let in_repo = match in_repo {
        Err(_) if Path::new(&repo).is_dir() && !matches!(place, Place::Draft(_)) => {
            let folder = PathBuf::from(&repo);
            tauri::async_runtime::spawn_blocking(move || crate::workspace::shadow::ensure(&folder)).await.map_err(|e| e.to_string())??;
            worktree::git(Path::new(&repo), &["rev-parse", "--show-toplevel"], None)
        }
        Err(_) if matches!(place, Place::Draft(_)) && Path::new(&repo).is_dir() && worktree::git(Path::new(&repo), &["rev-parse", "--git-dir"], None).is_err() => {
            return Err(app_err!("task.draftNeedsGit", "Bản nháp cần thư mục có Git. Chọn Làm thẳng trong thư mục, hoặc khởi tạo Git."));
        }
        other => other,
    };
    let root = in_repo.map_err(|e| app_err!("task.notGitRepo", "Thư mục không phải kho Git. {detail}", detail = e))?;
    let repo = dunce::canonicalize(root.trim()).map_err(|e| repo_unreadable(e))?;
    let acp_command = if native { None } else {
        Some(agent.acp_command(env::which).ok_or_else(|| app_err!("task.adapterMissing", "Không tìm thấy adapter cho {agent} hoặc npx trong PATH.", agent = agent.display_name()))?)
    };
    let previous_run = reuse.clone();
    // A later pipeline step continues in the worktree of a finished earlier step.
    let reuse = match reuse {
        None => None,
        Some(previous) => {
            if app.state::<TaskRuns>().busy(&previous)? {
                return Err(app_err!("task.previousRunning", "Bước trước vẫn đang chạy."));
            }
            let (stored, wt) = app.state::<Store>().run_worktree(&previous).map_err(|e| app_err!("task.previousWorktreeMissing", "Không tìm thấy worktree của bước trước: {detail}", detail = e))?;
            if stored != repo { return Err(app_err!("task.previousOtherRepo", "Bước trước thuộc repo khác.")); }
            Some(wt)
        }
    };
    // Back to the same agent: reopen its session instead of starting over, unless asked not to.
    let resumed = match previous_run.as_deref().filter(|_| !fresh.unwrap_or(false)) {
        Some(previous) => {
            let (owner, session, cost) = app.state::<Store>().session_of(previous).map_err(|e| app_err!("task.oldSessionUnreadable", "Không đọc được phiên cũ: {detail}", detail = e))?;
            let same = serde_json::to_value(agent).ok().and_then(|v| v.as_str().map(|s| s == owner)).unwrap_or(false);
            session.filter(|_| same).map(|s| (s, cost.unwrap_or(0.0)))
        }
        None => None,
    };
    // Notes for the run's log, once it exists.
    let mut notes = Vec::new();
    // The account: asked for, else the one of the run this continues (its session lives in
    // that account's folder), else the agent's active one.
    let run_account = previous_run.as_deref().and_then(|p| app.state::<Store>().account_of(p).ok().flatten());
    let account = crate::accounts::launch::launch(&app.state::<Store>(), agent, chosen_account(account.as_deref(), run_account.as_deref()), &private_dir(&app))?;
    acp_account(native, &account)?;
    notes.extend(launch_notes(&account));
    // `claude --resume` of a conversation that is not on this machine exits at once; a new
    // session told the recap is what the user gets anyway (as when `session/load` fails).
    let resumed = match resumed {
        Some((session, _)) if native && !crate::acp::claude_conn::session_saved_for(account.config_dir.as_deref(), &session) => {
            notes.push(app_err!("task.noteClaudeSessionGone", "Không tìm thấy phiên Claude cũ trên máy này. Mở phiên mới và gửi kèm tóm tắt."));
            None
        }
        other => other,
    };
    // Standalone read-only runs (Chỉ hỏi, read_only subagents) never delegate or share notes:
    // skip attaching tg-bridge so token usage matches the bare CLI.
    let need_bridge = !(approval == Approval::Deny && group.is_none() && reuse.is_none());
    // `claude -p` takes its MCP servers, tg-bridge, session and modes on the command line.
    let (command, mut launch) = match acp_command {
        Some(command) => (Cmd { env: account.env.clone(), unset: account.unset.clone(), ..command.into() }, None),
        None => {
            let (servers, bridge_on) = { let store = app.state::<Store>(); (crate::tasks::warm::user_servers(&store, &repo), need_bridge && bridge_enabled(&store)) };
            let hub = app.state::<Arc<BridgeHub>>().inner().clone();
            let launch = native_launch(hub, servers, bridge_on, parent.is_some(), &private_dir(&app), &mut notes).await?;
            (native_command(approval, resumed.as_ref().map(|(s, _)| s.as_str()), launch.file.as_ref().map(|f| f.path()), &prefs, &account)?, Some(launch))
        }
    };
    let timeout = setup_timeout(&command.program);
    let preset = crate::acp::claude_conn::preset_session(&command.args);
    // Only a throwaway draft goes away with the session; a question in place may become a task.
    let throwaway = approval == Approval::Deny && reuse.is_none() && place != Place::Direct;
    // Direct children share the parent's cwd, but select_adapter excludes warm bridges for them.
    let adapter = select_adapter(&app.state::<Store>(), &app.state::<warm::WarmPool>(), agent,
        &place, env::scoped_dir(&repo, scope.as_deref()),
        reuse.is_none() && resumed.is_none() && warm_fits(native, approval, &prefs), parent.is_some(), command, &account).await;
    // A new draft of a real task gets the project's setup script; not a question's throwaway draft, not a delegated agent.
    let setup_command = if !throwaway && parent.is_none() { crate::workspace::hooks::load(&app.state::<Store>(), &repo).setup } else { String::new() };
    let setup_sink: Arc<dyn EventSink> = Arc::new(AppSink(app.clone()));
    let setup = Some(Setup { command: &setup_command, sink: setup_sink, stops: &app.state::<Runs>() });
    let spawn_in = if native { scope.as_deref() } else { None };
    let (id, wt, mut child, warm) = prepare_with(&app.state::<Store>(), agent, &prompt, &repo, adapter, group.as_deref(), reuse, place, setup, spawn_in).await?;
    let pid = warm.as_ref().and_then(|w| w.pid).or(child.id());
    if let Some(thread) = &thread {
        if let Err(e) = app.state::<Store>().set_run_thread(&id, thread, scope.as_deref()) { eprintln!("Không lưu được cuộc trò chuyện: {e}"); }
    }
    if let Some((parent, _)) = &parent {
        if let Err(e) = app.state::<Store>().set_run_parent(&id, parent) { eprintln!("Không lưu được run cha: {e}"); }
    }
    if let Err(e) = app.state::<Store>().set_run_account(&id, &account.account) { eprintln!("Không lưu được tài khoản của run: {e}"); }
    let start_dir = match env::scoped_dir(&wt.path, scope.as_deref()) {
        Ok(dir) => dir,
        Err(e) => {
            terminate_adapter(&mut child, pid).await;
            if let Some(warm) = warm { warm.release(); }
            let _ = app.state::<Store>().finish_run(&id, "failed", None, crate::system::clock::now_ms());
            return Err(e.into());
        }
    };
    let sink = Arc::new(AppSink(app.clone()));
    let rules = Arc::new(RepoRules { app: app.clone(), repo: repo.to_string_lossy().into_owned(), agent });
    let session = match TaskSession::new(&id, agent, &wt.path, sink.clone(), rules) {
        Ok(session) => {
            session.set_approval(approval);
            if throwaway { session.set_throwaway(); }
            Arc::new(session)
        }
        Err(e) => {
            terminate_adapter(&mut child, pid).await;
            if let Some(warm) = warm { warm.release(); }
            let _ = app.state::<Store>().finish_run(&id, "failed", None, crate::system::clock::now_ms());
            return Err(e);
        }
    };
    let sink_dyn: Arc<dyn EventSink> = sink.clone();
    // The concrete `claude -p` connection of a launch with `--resume`, checked before `drive_session`.
    let mut resumed_conn = None;
    let mut warm_account = None;
    let (client, stderr, opened, config_file): (Arc<dyn AgentConn>, _, _, _) = match warm {
        Some(mut warm) => {
            if let Err(e) = warm.late.attach(session.clone()) { eprintln!("Không gắn được phiên mở sẵn: {e}"); }
            warm.relay_to(sink_dyn.clone(), &id, agent);
            // Its own MCP file and tg-bridge token serve the run; this launch's are not needed.
            launch = None;
            warm_account = Some(std::mem::take(&mut warm.account));
            let file = warm.mcp_file.take();
            (warm.client, Err(warm.stderr_task), Some((warm.session_id, warm.token, warm.notes)), file)
        }
        None => {
            let stdout = child.stdout.take().expect("piped stdout");
            let stdin = child.stdin.take().expect("piped stdin");
            let client: Arc<dyn AgentConn> = if native {
                let conn = ClaudeConn::start(stdout, stdin, session.clone());
                conn.expect_session(preset.clone());
                if resumed.is_some() { resumed_conn = Some(conn.clone()); }
                conn
            } else { Arc::new(AcpClient::start_with_timeout(stdout, stdin, session.clone(), timeout)) };
            (client, Ok(child.stderr.take().expect("piped stderr")), None, launch.as_mut().and_then(|l| l.file.take()))
        }
    };
    follow_mode(&session, &client);
    app.state::<TaskRuns>().0.lock().unwrap().insert(id.clone(), session.clone());
    let next = if single_turn.unwrap_or(false) { None } else {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        app.state::<SessionInboxes>().0.lock().unwrap().insert(id.clone(), tx);
        Some(rx)
    };
    sink.emit(started_event(&id, agent, format!("{} · {}", agent.display_name(), wt.path.display()), parent.as_ref().map(|(p, _)| p.as_str()), &account.account));
    for note in notes { session.note(note); }
    // A warm `claude -p` was opened asking (Hỏi trước); this run may want another mode.
    if opened.is_some() && approval != Approval::Ask {
        if let Err(e) = client.set_mode(approval) { session.note(mode_failed(agent, e)); }
    }
    if opened.is_none() && timeout == Duration::from_secs(300) {
        session.note(app_err!("task.notePreparingAdapter", "Đang chuẩn bị adapter. Lần đầu có thể mất vài phút để tải."));
    }
    let stderr_task = match stderr {
        Err(relay) => relay,
        Ok(stderr) => relay_stderr(stderr, sink.clone(), id.clone(), agent),
    };
    let launch_prefs = prefs.clone();
    let task_id = id.clone();
    let (cleanup_repo, cleanup_wt) = (repo.clone(), wt.clone());
    let scope_name = scope.clone();
    let scope = group.clone().unwrap_or_else(|| wt.run_id.clone());
    let is_child = parent.is_some();
    let env = TaskEnv { app: app.clone(), run_id: id.clone(), agent, scope, prompt: prompt.clone(), group: group.clone(), wt: wt.clone(), sink: sink.clone(), session: session.clone(),
        repo: repo.clone(), thread: thread.clone(), subfolder: scope_name.clone(), child: is_child };
    tauri::async_runtime::spawn(async move {
        // Alive until the run ends: `claude -p` reads them, and MCP servers it restarts too.
        let files = RunFiles { mcp: config_file, account, warm_account };
        // `claude -p` got its servers on the command line; an ACP session gets them in `session/new`.
        let mut servers: Vec<McpServer> = if native { Vec::new() } else { crate::tasks::warm::user_servers(&app.state::<Store>(), &repo) };
        let hub = app.state::<Arc<BridgeHub>>().inner().clone();
        let mut token = None;
        let mut opened_id = None;
        let reserved = match &opened { Some((_, reserved, _)) => reserved.clone(), None => launch.as_mut().and_then(NativeLaunch::take_token) };
        drop(launch);
        if let Some((session_id, _, notes)) = opened {
            for note in notes { session.note(note); }
            opened_id = Some(session_id);
        }
        if let Some(t) = reserved {
            if let Err(e) = hub.bind(&t, Arc::new(env)) { session.note(bridge_failed(e)); }
            token = Some(t);
        } else if opened_id.is_none() && !native && need_bridge && bridge_enabled(&app.state::<Store>()) {
            match (hub.address().await, bridge::executable()) {
                (Ok(addr), Some(exe)) => {
                    let t = hub.register(Arc::new(env));
                    servers.push(bridge_server(agent, exe, addr, t.clone(), is_child));
                    token = Some(t);
                }
                (Err(e), _) => session.note(bridge_failed(e)),
                (_, None) => session.note(bridge_no_exe()),
            }
        }
        let (mut resume, mut base) = resumed.map_or((None, 0.0), |(s, c)| (Some(s), c));
        let (mut client, mut child, mut pid, mut stderr_task) = (client, child, pid, stderr_task);
        if let Some(why) = match &resumed_conn { Some(conn) => refused_resume(conn).await, None => None } {
            // As when the file is missing: a new launch without `--resume`, told the recap.
            session.note(resume_refused(why));
            terminate_adapter(&mut child, pid).await;
            stderr_task.abort();
            let fresh = native_command(approval, None, files.mcp.as_ref().map(|f| f.path()), &launch_prefs, &files.account)
                .and_then(|command| Ok((spawn_adapter(&command, &start_dir)?, crate::acp::claude_conn::preset_session(&command.args))));
            match fresh {
                Ok((mut fresh, preset)) => {
                    pid = fresh.id();
                    if let Some(pid) = pid { crate::system::resources::register(pid, crate::system::resources::Owner::Run(task_id.clone())); }
                    let (stdout, stdin) = (fresh.stdout.take().expect("piped stdout"), fresh.stdin.take().expect("piped stdin"));
                    let conn = ClaudeConn::start(stdout, stdin, session.clone());
                    conn.expect_session(preset);
                    client = conn;
                    follow_mode(&session, &client);
                    stderr_task = relay_stderr(fresh.stderr.take().expect("piped stderr"), sink.clone(), task_id.clone(), agent);
                    child = fresh;
                    (resume, base) = (None, 0.0);
                }
                // `drive_session` then fails on the dead launch and ends the run as usual.
                Err(e) => session.note(e),
            }
        }
        session.set_cost_base(base);
        // `claude -p` was launched with the model and effort, except a warm one (no effort, see `warm_fits`).
        let prefs = if native && opened_id.is_none() { SessionPrefs::default() } else { prefs };
        let plan = SessionPlan { cwd: &start_dir, prompt: prompt.clone(), recap, servers: &servers, resume, opened: opened_id, next, idle_limit: crate::system::idle::idle_limit(&app.state::<Store>()), prefs, compact: compact.unwrap_or(false) };
        let next_stop = || {
            let (tx, rx) = oneshot::channel();
            if let Ok(mut runs) = app.state::<Runs>().0.lock() { runs.insert(task_id.clone(), tx); }
            rx
        };
        let on_opened = |sid: &str| {
            if let Err(e) = app.state::<Store>().set_acp_session(&task_id, sid) { eprintln!("Không lưu được phiên ACP: {e}"); }
        };
        let on_turn = |end: &TurnEnd| {
            if let Some(error) = &end.error {
                let mut event = AgentEvent::new(&task_id, agent, "stderr");
                event.line = Some(error.clone());
                sink.emit(event);
            }
            if let Err(e) = app.state::<Store>().set_run_status(&task_id, "idle") { eprintln!("Không lưu được trạng thái: {e}"); }
            let mut event = AgentEvent::new(&task_id, agent, "turn_end");
            event.data = Some(json!({"status": end.status}));
            sink.emit(event);
        };
        let (status, error) = drive_session(&*client, &session, plan, next_stop, on_opened, on_turn, async { let _ = child.wait().await; }).await;
        app.state::<SessionInboxes>().0.lock().unwrap().remove(&task_id);
        client.close();
        if let Some(t) = token { hub.unregister(&t); }
        terminate_adapter(&mut child, pid).await;
        // Descendants may keep stderr open; do not leave an unbounded log task behind.
        stderr_task.abort();
        let _ = stderr_task.await;
        if let Some(error) = error {
            let mut event = AgentEvent::new(&task_id, agent, "stderr");
            event.line = Some(error);
            sink.emit(event);
        }
        let code = if status == "done" { Some(0) } else { None };
        if let Err(e) = app.state::<Store>().finish_run(&task_id, status, code, crate::system::clock::now_ms()) {
            eprintln!("Không lưu được trạng thái lượt chạy: {e}");
        }
        if let Some(done) = child_done { let _ = done.send((status.to_string(), session.last_reply())); }
        app.state::<TaskRuns>().0.lock().unwrap().remove(&task_id);
        app.state::<Runs>().0.lock().unwrap().remove(&task_id);
        if throwaway {
            // Nothing of a question is kept: its draft goes away with the session.
            if let Err(e) = worktree::remove(&cleanup_repo, &cleanup_wt, true) { eprintln!("Không dọn được bản nháp tạm: {e}"); }
        }
        let mut event = AgentEvent::new(&task_id, agent, "exit");
        event.code = code;
        event.data = Some(json!({"status":status}));
        sink.emit(event);
    });
    Ok(id)
}

/// Asks an open session for a fresh context table (Claude: `get_context_usage`, 0 token).
#[tauri::command(async)]
pub fn refresh_context(tasks: State<'_, TaskRuns>, run_id: String) -> Result<(), AppError> {
    let session = tasks.0.lock().map_err(|_| sessions_unreadable())?.get(&run_id).cloned();
    session.ok_or_else(headless::session_closed)?.refresh_context();
    Ok(())
}

/// Changes how an open session answers permission requests (Hỏi trước, Tự động, Chỉ hỏi); the session's mode hook (Claude) follows.
#[tauri::command(async)]
pub fn set_approval(tasks: State<'_, TaskRuns>, run_id: String, approval: Approval) -> Result<(), AppError> {
    let session = tasks.0.lock().map_err(|_| sessions_unreadable())?.get(&run_id).cloned();
    session.ok_or_else(headless::session_closed)?.switch_approval(approval)
}

/// Branches a draft can start from.
#[tauri::command(async)]
pub fn list_branches(repo: String) -> Result<Vec<String>, AppError> {
    worktree::branches(Path::new(&repo)).map_err(AppError::from)
}

#[tauri::command(async)]
pub fn send_message(app: AppHandle, tasks: State<'_, TaskRuns>, inboxes: State<'_, SessionInboxes>, store: State<'_, Store>, run_id: String, prompt: String) -> Result<(), AppError> {
    if prompt.trim().is_empty() { return Err(app_err!("task.emptyMessage", "Hãy nhập nội dung tin nhắn.")); }
    if let Some(sent) = headless::send_headless(&app, &run_id, &prompt) { return sent; }
    let inbox = inboxes.0.lock().map_err(|_| sessions_unreadable())?.get(&run_id).cloned();
    let session = tasks.0.lock().map_err(|_| sessions_unreadable())?.get(&run_id).cloned();
    let (Some(inbox), Some(session)) = (inbox, session) else { return Err(headless::session_closed()); };
    if !start_turn(&session) { return Err(agent_busy()); }
    deliver(app, &store, &run_id, &session, &inbox, prompt)
}

/// Sends a message to a session whose turn the caller has just claimed (`start_turn`).
fn deliver(app: AppHandle, store: &Store, run_id: &str, session: &TaskSession, inbox: &tokio::sync::mpsc::UnboundedSender<String>, prompt: String) -> Result<(), AppError> {
    if let Err(e) = store.set_run_status(run_id, "running") { eprintln!("Không lưu được trạng thái: {e}"); }
    let mut event = AgentEvent::new(run_id, session.agent(), "user");
    event.line = Some(prompt.clone());
    AppSink(app).emit(event);
    inbox.send(prompt).map_err(|_| {
        session.set_busy(false);
        headless::session_closed()
    })
}

/// How often `wake_parent` looks whether the parent's turn has ended.
const WAKE_POLL: Duration = Duration::from_secs(3);
/// How long `wake_parent` keeps waiting for a busy parent before giving up.
const WAKE_FOR: Duration = Duration::from_secs(2 * 60 * 60);

/// Once every task a parent delegated has finished, sends it their outcomes as a message
/// (`delegate::wake_message`), as soon as its own turn is over. The parent can then end its
/// turn right after `delegate` instead of keeping it open on `wait_delegated`, which costs a
/// model round trip with the whole context each time. Outcomes it already got from
/// `wait_delegated` are not sent again.
pub(crate) async fn wake_parent(app: AppHandle, parent: String) {
    let all = app.state::<Arc<delegate::Delegations>>().inner().clone();
    let deadline = tokio::time::Instant::now() + WAKE_FOR;
    loop {
        // Another child is still going: its own end wakes the parent with everything.
        if all.running(&parent) > 0 || all.unreported(&parent).is_empty() { return; }
        let inbox = app.state::<SessionInboxes>().0.lock().ok().and_then(|m| m.get(&parent).cloned());
        let session = app.state::<TaskRuns>().0.lock().ok().and_then(|m| m.get(&parent).cloned());
        let (Some(inbox), Some(session)) = (inbox, session) else { return };
        if start_turn(&session) {
            let list = all.take_unreported(&parent);
            if list.is_empty() { session.set_busy(false); return; }
            let store = app.state::<Store>();
            if let Err(e) = deliver(app.clone(), &store, &parent, &session, &inbox, delegate::wake_message(&list)) {
                eprintln!("Không báo được kết quả việc con cho agent cha: {}", e.message);
            }
            return;
        }
        if tokio::time::Instant::now() >= deadline { return; }
        tokio::time::sleep(WAKE_POLL).await;
    }
}

#[tauri::command(async)]
pub fn respond_permission(tasks: State<'_, TaskRuns>, run_id: String, request_id: String, option_id: String, always: bool) -> Result<(), AppError> {
    let session = tasks.0.lock().map_err(|_| sessions_unreadable())?.get(&run_id).cloned().ok_or_else(headless::run_ended)?;
    session.respond_permission(&request_id, &option_id, always)
}
#[cfg(test)]
mod tests;
