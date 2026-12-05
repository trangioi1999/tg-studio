//! Starts an agent as a child process in a working folder and streams every
//! output line to the UI as an `agent-event`.

use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::oneshot;

use crate::agents::adapters::AgentKind;
use crate::system::env;
use crate::store::{NewRun, Store};
use crate::usage::{self, Usage};
use crate::AppError;

const EVENT: &str = "agent-event";

/// Running agents, keyed by run id. The sender stops the run.
#[derive(Default)]
pub struct Runs(pub(crate) Mutex<HashMap<String, oneshot::Sender<()>>>);

/// A headless run whose process stays open for the next question (Claude reads them as
/// JSON lines on stdin). Closing `input` ends the process after its current answer.
pub struct HeadlessSession {
    agent: AgentKind,
    input: Mutex<Option<tokio::sync::mpsc::UnboundedSender<String>>>,
    busy: AtomicBool,
    /// Bumped by every question and every answer, so a stale idle timer does nothing.
    generation: AtomicU64,
}

impl HeadlessSession {
    /// Hands a question to the process unless it is still answering. `before` runs once the
    /// question is accepted but before the CLI sees it, so the UI hears of the question
    /// before any answer. Err: what to tell the user.
    fn ask(&self, prompt: &str, before: impl FnOnce()) -> Result<(), AppError> {
        // One lock with the idle timer: it never closes the input between check and send.
        let input = self.input.lock().unwrap();
        let Some(tx) = input.as_ref().filter(|tx| !tx.is_closed()) else { return Err(session_closed()) };
        if self.busy.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).is_err() {
            return Err(super::agent_busy());
        }
        self.generation.fetch_add(1, Ordering::SeqCst);
        before();
        if tx.send(self.agent.headless_input(prompt).unwrap_or_default()).is_err() {
            self.busy.store(false, Ordering::SeqCst);
            return Err(session_closed());
        }
        Ok(())
    }

    /// The answer is complete. Returns the generation an idle timer must still see to close.
    fn answered(&self) -> u64 {
        let _input = self.input.lock().unwrap();
        self.busy.store(false, Ordering::SeqCst);
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Ends the process after its answer, unless a question came after `generation`.
    fn close_if_idle(&self, generation: u64) -> bool {
        let mut input = self.input.lock().unwrap();
        let idle = self.generation.load(Ordering::SeqCst) == generation && !self.busy.load(Ordering::SeqCst);
        if idle { input.take(); }
        idle
    }

    #[cfg(test)]
    fn close(&self) { self.input.lock().unwrap().take(); }
}

#[derive(Default)]
pub struct HeadlessSessions(pub(crate) Mutex<HashMap<String, Arc<HeadlessSession>>>);

/// A live headless session closes after this long without a question, like an ACP session.

/// `Some(status)` when this stdout line ends one answer of a live Claude session.
fn turn_status(line: &str) -> Option<&'static str> {
    let v: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    (v["type"] == "result").then(|| if v["is_error"] == true { "failed" } else { "done" })
}

/// The next question of an open headless session. `None`: no such session (an ACP run).
/// The session's process is gone. The UI matches this code to reopen a question's session.
pub(crate) fn session_closed() -> AppError { app_err!("task.sessionClosed", "Phiên này đã đóng.") }

/// The run has no live process or session any more.
pub(crate) fn run_ended() -> AppError { app_err!("task.runEnded", "Lượt chạy này đã kết thúc.") }

pub(crate) fn send_headless(app: &AppHandle, run_id: &str, prompt: &str) -> Option<Result<(), AppError>> {
    let session = app.state::<HeadlessSessions>().0.lock().ok()?.get(run_id).cloned()?;
    Some(session.ask(prompt, || {
        log_store_error(app.state::<Store>().set_run_status(run_id, "running"));
        let mut ev = AgentEvent::new(run_id, session.agent, "user");
        ev.line = Some(prompt.to_string());
        publish(app, ev);
    }))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    pub(crate) run_id: String,
    pub(crate) agent: AgentKind,
    /// "started" | "log" | "stderr" | "usage" | "limits" | "exit" | ACP kinds
    pub(crate) kind: &'static str,
    pub(crate) line: Option<String>,
    pub(crate) usage: Option<Usage>,
    pub(crate) code: Option<i32>,
    pub(crate) data: Option<serde_json::Value>,
    pub(crate) at_ms: u64,
}

impl AgentEvent {
    pub(crate) fn new(run_id: &str, agent: AgentKind, kind: &'static str) -> Self {
        let at_ms = now_ms();
        Self {
            run_id: run_id.to_string(),
            agent,
            kind,
            line: None,
            usage: None,
            code: None,
            at_ms,
            data: None,
        }
    }
}

use crate::system::clock::now_ms;

/// Claude's partial-message line (`--include-partial-messages`).
fn is_stream_chunk(line: &str) -> bool {
    line.starts_with(r#"{"type":"stream_event""#)
}

/// Writes an event to the run history. "exit" is saved through `finish_run`.
fn save_event(store: &Store, ev: &AgentEvent) -> rusqlite::Result<()> {
    // A streamed chunk is repeated whole by the final `assistant` line, which is kept.
    if ev.kind == "log" && ev.line.as_deref().is_some_and(is_stream_chunk) { return Ok(()); }
    // Live counters only: they never reach history or the ledger.
    if matches!(ev.kind, "progress" | "context") { return Ok(()); }
    match (ev.kind, &ev.line, &ev.usage) {
        ("started" | "log" | "stderr" | "user", Some(line), _) => {
            store.append_line(&ev.run_id, ev.kind, line, ev.at_ms)
        }
        ("message", _, _) => match ev.data.as_ref().and_then(|v| v["text"].as_str()) {
            Some(text) => store.append_line(&ev.run_id, "message", text, ev.at_ms),
            None => Ok(()),
        },
        ("usage", _, Some(u)) => store.add_usage(&ev.run_id, ev.at_ms, u),
        // tg-bridge activity reads like a log line when history is reopened.
        ("bridge", Some(line), _) => store.append_line(&ev.run_id, "log", line, ev.at_ms),
        ("limits", _, _) => match ev.data.as_ref().map(|v| serde_json::from_value::<Vec<crate::usage::LimitWindow>>(v["windows"].clone())) {
            Some(Ok(windows)) => store.set_limits(ev.agent, &windows, ev.at_ms),
            _ => Ok(()),
        },
        _ => Ok(()),
    }
}

fn final_status(stopped: bool, code: Option<i32>) -> &'static str {
    match (stopped, code) {
        (true, _) => "stopped",
        (false, Some(0)) => "done",
        (false, _) => "failed",
    }
}

/// History is a convenience: a storage error must never break a run.
fn log_store_error(result: rusqlite::Result<()>) {
    if let Err(e) = result {
        eprintln!("Không ghi được lịch sử lượt chạy: {e}");
    }
}

pub(crate) fn publish(app: &AppHandle, ev: AgentEvent) {
    log_store_error(save_event(&app.state::<Store>(), &ev));
    let _ = app.emit(EVENT, ev);
}

#[tauri::command]
pub async fn start_agent(
    app: AppHandle,
    runs: State<'_, Runs>,
    agent: AgentKind,
    prompt: String,
    cwd: String,
    thread: Option<String>,
    resume_from: Option<String>,
    scope: Option<String>,
    prefs: Option<crate::agents::options::SessionPrefs>,
    account: Option<String>,
) -> Result<String, AppError> {
    let unsupported = || app_err!("task.askUnsupported", "{agent} chưa hỗ trợ quyền Chỉ hỏi. Chọn quyền Sửa code để dùng agent này.", agent = agent.display_name());
    if agent.headless_args(&prompt).is_none() { return Err(unsupported()); }
    if !std::path::Path::new(&cwd).is_dir() {
        return Err(app_err!("task.missingDir", "Thư mục không tồn tại: {path}", path = &cwd));
    }
    let bin = tauri::async_runtime::spawn_blocking(move || env::which(agent.binary()))
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| app_err!("task.binaryMissing", "Không tìm thấy `{binary}` trong PATH.", binary = agent.binary()))?;

    let (mut args, input) = agent.headless_invocation(&prompt, &bin).ok_or_else(unsupported)?;
    // The next question of a conversation continues the CLI's session, if it was this agent's.
    if let Some((owner, Some(session), _)) = resume_from.as_deref().and_then(|run| app.state::<Store>().session_of(run).ok()) {
        if serde_json::to_value(agent).ok().and_then(|v| v.as_str().map(|s| s == owner)).unwrap_or(false) {
            args = agent.resume_args(args, &session);
        }
    }
    // Model and effort go right after the first word (`-p` / `exec`), before any subcommand or prompt.
    let flags = crate::agents::options::headless_flags(agent, &prefs.unwrap_or_default());
    if !flags.is_empty() { args.splice(1..1, flags); }
    // MCP servers enabled for Claude reach headless runs too; the user's own config still applies.
    // The config holds tokens: a private file, not an argument anyone could read with `ps`.
    let mut mcp_file = None;
    let private = {
        use tauri::Manager;
        app.path().app_data_dir().ok().filter(|d| std::fs::create_dir_all(d).is_ok()).unwrap_or_else(std::env::temp_dir)
    };
    // The account: asked for, else the one of the run this continues, else the active one.
    let run_account = resume_from.as_deref().and_then(|run| app.state::<Store>().account_of(run).ok().flatten());
    let account = crate::accounts::launch::launch(&app.state::<Store>(), agent, crate::tasks::chosen_account(account.as_deref(), run_account.as_deref()), &private)?;
    if let Some(settings) = &account.settings {
        // Before `--mcp-config`, which takes every value after it.
        args.extend(["--settings".to_string(), settings.path().to_string_lossy().into_owned()]);
    }
    if agent == AgentKind::Claude {
        let dir = private.clone();
        if let Some(file) = crate::integrations::mcp::ConfigFile::write(&crate::integrations::mcp::load_for(&app.state::<Store>(), std::path::Path::new(&cwd)), &dir)? {
            args.extend(["--mcp-config".to_string(), file.arg()]);
            mcp_file = Some(file);
        }
    }
    let mut command = env::command(&bin);
    for key in &account.unset { command.env_remove(key); }
    command.args(&args).current_dir(env::scoped_dir(std::path::Path::new(&cwd), scope.as_deref())?).env("PATH", env::login_path())
        .envs(account.env.iter().map(|(k, v)| (k, v)))
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    if agent == AgentKind::Claude
        && std::env::var_os("ENABLE_TOOL_SEARCH").is_none()
        && !account.env.iter().any(|(k, _)| k == "ENABLE_TOOL_SEARCH")
    {
        command.env("ENABLE_TOOL_SEARCH", "true");
    }
    env::isolate(&mut command);
    let mut child = command.spawn().map_err(|e| app_err!("task.spawnFailed", "Không chạy được {program}: {detail}", program = bin.display(), detail = e))?;
    let run_id = uuid::Uuid::new_v4().to_string();
    let registration = crate::system::resources::Registration::new(child.id(), crate::system::resources::Owner::Run(run_id.clone()));
    // A live session keeps stdin open and writes each question as it comes.
    let live = agent.headless_input("").is_some();
    if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
        let _ = tx.send(text);
        if live {
            let session = Arc::new(HeadlessSession { agent, input: Mutex::new(Some(tx)), busy: AtomicBool::new(true), generation: AtomicU64::new(0) });
            app.state::<HeadlessSessions>().0.lock().map_err(|_| super::sessions_unreadable())?.insert(run_id.clone(), session);
        } else {
            drop(tx);
        }
        tauri::async_runtime::spawn(async move {
            use tokio::io::AsyncWriteExt;
            while let Some(text) = rx.recv().await {
                if stdin.write_all(text.as_bytes()).await.is_err() || stdin.flush().await.is_err() { break; }
            }
            let _ = stdin.shutdown().await;
        });
    }
    let pid = child.id();

    let stdout = child.stdout.take().ok_or_else(|| app_err!("task.outputUnreadable", "Không đọc được {stream}", stream = "stdout"))?;
    let stderr = child.stderr.take().ok_or_else(|| app_err!("task.outputUnreadable", "Không đọc được {stream}", stream = "stderr"))?;
    let (stop_tx, stop_rx) = oneshot::channel::<()>();
    runs.0
        .lock()
        .map_err(|_| super::sessions_unreadable())?
        .insert(run_id.clone(), stop_tx);

    log_store_error(app.state::<Store>().insert_run(&NewRun {
        id: &run_id,
        agent,
        prompt: &prompt,
        cwd: &cwd,
        started_at: now_ms(),
    }));

    if let Some(thread) = &thread { log_store_error(app.state::<Store>().set_run_thread(&run_id, thread, scope.as_deref())); }
    log_store_error(app.state::<Store>().set_run_account(&run_id, &account.account));
    publish(&app, crate::tasks::started_event(&run_id, agent, format!("{} · {}", bin.display(), cwd), None, &account.account));
    // As a task does: the account is gone (the default answers) or a secret is missing.
    for note in crate::tasks::launch_notes(&account) { publish(&app, crate::tasks::note_event(&run_id, agent, note)); }

    {
        let app = app.clone();
        let id = run_id.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            let mut session_saved = false;
            let mut totals = usage::SessionTotals::default();
            let session = app.state::<HeadlessSessions>().0.lock().ok().and_then(|s| s.get(&id).cloned());
            while let Ok(Some(line)) = lines.next_line().await {
                if !session_saved {
                    if let Some(session) = usage::headless_session_id(agent, &line) {
                        log_store_error(app.state::<Store>().set_acp_session(&id, &session));
                        session_saved = true;
                    }
                }
                if let Some(u) = usage::parse_line(agent, &line) {
                    let mut ev = AgentEvent::new(&id, agent, "usage");
                    // Each answer of a live session reports its own tokens.
                    ev.usage = Some(if session.is_some() { totals.add(&u) } else { u });
                    publish(&app, ev);
                }
                if let Some(windows) = usage::parse_limits(agent, &line) {
                    let mut ev = AgentEvent::new(&id, agent, "limits");
                    ev.data = Some(serde_json::json!({ "windows": windows }));
                    publish(&app, ev);
                }
                let ended = session.as_ref().and(turn_status(&line));
                let mut ev = AgentEvent::new(&id, agent, "log");
                ev.line = Some(line);
                publish(&app, ev);
                if let (Some(status), Some(session)) = (ended, &session) {
                    let generation = session.answered();
                    // Under the sessions lock: once `exit` has removed the session, its
                    // final status must not be turned back into `idle`.
                    if let Ok(open) = app.state::<HeadlessSessions>().0.lock() {
                        if open.contains_key(&id) {
                            log_store_error(app.state::<Store>().set_run_status(&id, "idle"));
                            let mut ev = AgentEvent::new(&id, agent, "turn_end");
                            ev.data = Some(serde_json::json!({ "status": status }));
                            publish(&app, ev);
                        }
                    }
                    let session = session.clone();
                    let limit = crate::system::idle::idle_limit(&app.state::<Store>());
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(limit).await;
                        session.close_if_idle(generation);
                    });
                }
            }
        });
    }
    {
        let app = app.clone();
        let id = run_id.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let mut ev = AgentEvent::new(&id, agent, "stderr");
                ev.line = Some(line);
                publish(&app, ev);
            }
        });
    }
    {
        let app = app.clone();
        let id = run_id.clone();
        tauri::async_runtime::spawn(async move {
            let registration = registration;
            // Removed once the CLI has exited.
            let _files = crate::tasks::RunFiles { mcp: mcp_file, account, warm_account: None };
            let finished = tokio::select! {
                status = child.wait() => Some(status),
                _ = stop_rx => None,
            };
            let stopped = finished.is_none();
            let code = match finished {
                Some(status) => status.ok().and_then(|s| s.code()),
                None => {
                    if let Some(pid) = pid { env::kill_tree(pid).await; }
                    let _ = child.kill().await;
                    None
                }
            };
            drop(registration);
            if let Ok(mut map) = app.state::<Runs>().0.lock() {
                map.remove(&id);
            }
            if let Ok(mut map) = app.state::<HeadlessSessions>().0.lock() {
                map.remove(&id);
            }
            let mut ev = AgentEvent::new(&id, agent, "exit");
            ev.code = code;
            log_store_error(app.state::<Store>().finish_run(
                &id,
                final_status(stopped, code),
                code,
                ev.at_ms,
            ));
            let _ = app.emit(EVENT, ev);
        });
    }

    Ok(run_id)
}

#[tauri::command(async)]
pub fn stop_agent(runs: State<'_, Runs>, delegations: State<'_, std::sync::Arc<crate::tasks::delegate::Delegations>>, run_id: String) -> Result<(), AppError> {
    // Stopping an agent stops the agents it delegated to as well.
    for d in delegations.of_parent(&run_id).into_iter().filter(|d| d.active()) {
        if let Some(child) = &d.child {
            if let Some(tx) = runs.0.lock().map_err(|_| super::sessions_unreadable())?.remove(child) { let _ = tx.send(()); }
        }
    }
    let sender = runs.0.lock().map_err(|_| super::sessions_unreadable())?.remove(&run_id);
    match sender {
        Some(tx) => {
            let _ = tx.send(());
            Ok(())
        }
        None => Err(run_ended()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store_with_run() -> Store {
        let store = Store::open_in_memory().unwrap();
        store
            .insert_run(&NewRun {
                id: "r",
                agent: AgentKind::Codex,
                prompt: "p",
                cwd: "/tmp",
                started_at: 1,
            })
            .unwrap();
        store
    }

    fn event(kind: &'static str, line: Option<&str>) -> AgentEvent {
        let mut ev = AgentEvent::new("r", AgentKind::Codex, kind);
        ev.line = line.map(str::to_string);
        ev
    }

    /// Partial messages only show the answer as it is written; its final `assistant` line
    /// has the whole text, so history keeps that and none of the dozens of chunks.
    #[test]
    fn streamed_chunks_are_shown_but_not_saved() {
        let store = store_with_run();
        let fixture = include_str!("../../tests/fixtures/claude/2.1.318/ask-session.jsonl");
        for line in fixture.lines() { save_event(&store, &event("log", Some(line))).unwrap(); }
        let saved = store.list_runs(1).unwrap().remove(0).lines;
        assert!(saved.iter().all(|l| !l.line.contains("\"stream_event\"")));
        assert_eq!(saved.len(), fixture.lines().filter(|l| !l.contains("\"type\":\"stream_event\"")).count());
    }

    #[test]
    fn progress_and_context_are_not_saved() {
        let store = store_with_run();
        for kind in ["progress", "context"] {
            let mut ev = event(kind, Some("không được lưu"));
            ev.data = Some(serde_json::json!({"outputTokens": 5}));
            save_event(&store, &ev).unwrap();
        }
        assert!(store.list_runs(1).unwrap().remove(0).lines.is_empty());
    }

    #[test]
    fn saves_lines_and_usage_but_not_exit() {
        let store = store_with_run();
        save_event(&store, &event("started", Some("s"))).unwrap();
        save_event(&store, &event("log", Some("l"))).unwrap();
        save_event(&store, &event("stderr", Some("e"))).unwrap();
        save_event(&store, &event("exit", None)).unwrap();
        let mut with_usage = event("usage", None);
        with_usage.usage = Some(Usage {
            input_tokens: 7,
            source: "tokens",
            ..Default::default()
        });
        save_event(&store, &with_usage).unwrap();

        let run = store.list_runs(1).unwrap().remove(0);
        let kinds: Vec<_> = run.lines.iter().map(|l| l.kind.as_str()).collect();
        assert_eq!(kinds, ["started", "log", "stderr"]);
        assert_eq!(run.usage.unwrap().input_tokens, 7);
        assert_eq!(run.status, "running");
    }

    #[test]
    fn acp_messages_are_persisted_as_message_lines() {
        let store = store_with_run();
        let mut message = event("message", None);
        message.data = Some(serde_json::json!({"text":"Đang sửa file\n"}));
        save_event(&store, &message).unwrap();
        let run = store.list_runs(1).unwrap().remove(0);
        assert_eq!(run.lines, vec![crate::store::StoredLine { kind: "message".into(), line: "Đang sửa file\n".into() }]);
    }

    fn live(busy: bool) -> (HeadlessSession, tokio::sync::mpsc::UnboundedReceiver<String>) {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        (HeadlessSession { agent: AgentKind::Claude, input: Mutex::new(Some(tx)), busy: AtomicBool::new(busy), generation: AtomicU64::new(0) }, rx)
    }

    #[test]
    fn a_live_session_takes_one_question_at_a_time() {
        let (session, mut rx) = live(true);
        assert_eq!(session.ask("hai", || {}).unwrap_err().message, "Agent đang chạy. Hãy chờ hoặc dừng trước.");
        assert!(rx.try_recv().is_err(), "không được ghi chồng khi đang trả lời");
        session.answered();
        session.ask("hai", || {}).unwrap();
        let line: serde_json::Value = serde_json::from_str(rx.try_recv().unwrap().trim()).unwrap();
        assert_eq!(line["message"]["content"], "hai");
        assert_eq!(session.ask("ba", || {}).unwrap_err().code, "task.agentBusy");
    }

    #[test]
    fn a_closed_session_refuses_questions_and_frees_itself() {
        let (session, _rx) = live(false);
        session.close();
        assert_eq!(session.ask("hai", || {}).unwrap_err().code, "task.sessionClosed");
        session.answered();
        let (session, rx) = live(false);
        drop(rx);
        assert_eq!(session.ask("hai", || {}).unwrap_err().code, "task.sessionClosed", "tiến trình đã thoát");
        assert!(!session.busy.load(Ordering::SeqCst));
    }

    #[test]
    fn a_question_after_an_answer_cancels_its_idle_timer() {
        let (session, mut rx) = live(true);
        let timer = session.answered();
        session.ask("hai", || {}).unwrap();
        assert!(!session.close_if_idle(timer), "câu mới phải huỷ hẹn giờ cũ");
        assert!(rx.try_recv().is_ok());
        let later = session.answered();
        assert!(session.close_if_idle(later));
        assert_eq!(session.ask("ba", || {}).unwrap_err().code, "task.sessionClosed");
    }

    #[test]
    fn the_question_is_announced_before_the_cli_sees_it() {
        let (session, mut rx) = live(false);
        let mut seen_before = None;
        session.ask("hai", || seen_before = Some(rx.try_recv().is_err())).unwrap();
        assert_eq!(seen_before, Some(true));
        let mut called = false;
        assert!(session.ask("ba", || called = true).is_err());
        assert!(!called, "câu bị từ chối thì không báo lên UI");
    }

    #[test]
    fn every_result_ends_one_answer_of_the_fixture() {
        let fixture = include_str!("../../tests/fixtures/claude/2.1.318/ask-session.jsonl");
        assert_eq!(fixture.lines().filter_map(turn_status).collect::<Vec<_>>(), ["done", "done"]);
        assert_eq!(turn_status(r#"{"type":"result","is_error":true}"#), Some("failed"));
        assert_eq!(turn_status("không phải json"), None);
    }

    /// The CLI contract a live ask session relies on, with the real Claude Code:
    /// questions on stdin, one `result` per answer, memory across answers, nothing written.
    /// Writing being refused is `live_read_only_run_cannot_write`.
    /// `TG_LIVE_ACP=1 cargo test live_claude_ask_session -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn live_claude_ask_session_two_questions() {
        if std::env::var("TG_LIVE_ACP").is_err() { return; }
        use tokio::io::AsyncWriteExt;
        let dir = std::env::temp_dir().join(format!("tg-ask-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "màu yêu thích: xanh lá\n").unwrap();
        let program = env::which("claude").expect("claude CLI");
        let (args, first) = AgentKind::Claude.headless_invocation("Đọc a.txt rồi cho biết màu yêu thích ghi trong đó.", &program).unwrap();
        let mut child = env::command(&program).args(&args).current_dir(&dir).env("PATH", env::login_path())
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true).spawn().unwrap();
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(first.unwrap().as_bytes()).await.unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let (mut answers, mut totals, mut text) = (Vec::new(), usage::SessionTotals::default(), String::new());
        let mut last = None;
        let mut asked = std::time::Instant::now();
        while let Some(line) = lines.next_line().await.unwrap() {
            let v: serde_json::Value = serde_json::from_str(&line).unwrap();
            if v["type"] == "stream_event" && v["event"]["delta"]["type"] == "text_delta" && text.is_empty() {
                eprintln!("chữ đầu sau {:?}", asked.elapsed());
            }
            if v["type"] == "stream_event" { if let Some(t) = v["event"]["delta"]["text"].as_str() { text.push_str(t); } }
            if let Some(u) = usage::parse_line(AgentKind::Claude, &line) { last = Some(totals.add(&u)); }
            if let Some(status) = turn_status(&line) {
                answers.push((status, std::mem::take(&mut text)));
                if answers.len() == 1 {
                    asked = std::time::Instant::now();
                    stdin.write_all(AgentKind::Claude.headless_input("Màu bạn vừa nói là màu gì? Chỉ ghi tên màu.").unwrap().as_bytes()).await.unwrap();
                } else {
                    drop(stdin);
                    break;
                }
            }
        }
        let code = child.wait().await.unwrap();
        eprintln!("{answers:?} {last:?}");
        assert_eq!(answers.iter().map(|a| a.0).collect::<Vec<_>>(), ["done", "done"]);
        assert!(answers[1].1.to_lowercase().contains("xanh"), "câu hai phải nhớ câu một: {:?}", answers[1].1);
        assert!(code.success(), "đóng stdin thì CLI thoát bình thường");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "Chỉ hỏi không được ghi gì vào thư mục");
        let last = last.unwrap();
        assert!(last.cumulative && last.output_tokens > 0 && last.cost_usd.is_some());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn status_follows_stop_then_exit_code() {
        assert_eq!(final_status(true, None), "stopped");
        assert_eq!(final_status(true, Some(0)), "stopped");
        assert_eq!(final_status(false, Some(0)), "done");
        assert_eq!(final_status(false, Some(2)), "failed");
        assert_eq!(final_status(false, None), "failed");
    }
}
