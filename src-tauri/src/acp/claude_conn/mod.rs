//! `claude -p --input-format stream-json --output-format stream-json` spoken in-process:
//! lines from Claude's stdout become the ACP calls and notifications `TaskSession` already
//! handles (see claude-agent-acp for the shapes), and ACP requests become stdin lines.
//! It spawns nothing: the caller hands it the process's stdout and stdin.
//!
//! `set_permission_mode`, `set_model` and `interrupt` were run against Claude CLI 2.1.332 with
//! `--permission-prompt-tool stdio --permission-prompts host` (0 tokens, not logged in):
//! after `initialize`, every one answers `success`: `set_permission_mode` with `"default"`,
//! `"manual"`, `"plan"` and `"acceptEdits"` (`manual` is accepted too, apparently without
//! being checked), `set_model` `{model:"sonnet"}`, and `interrupt` with no turn running.
//! The SDK's canonical name for asking is `"default"` (`ASK_MODE`).
//!
//! `can_use_tool`, checked on 2026-11-27 against the Agent SDK TypeScript docs
//! (code.claude.com/docs/en/agent-sdk/typescript.md: `CanUseTool`, `PermissionResult`) and
//! the package `@anthropic-ai/claude-agent-sdk` 0.3.332 (`sdk.d.ts`:
//! `SDKControlPermissionRequest`, `SDKControlResponse`; `sdk.mjs`: `processControlRequest`,
//! `handleControlRequest`). Both agree:
//! - Claude asks on stdout `{"type":"control_request","request_id":…,"request":{"subtype":
//!   "can_use_tool","tool_name":…,"input":{…},"tool_use_id":…}}`, with optional fields
//!   (`permission_suggestions`, `blocked_path`, `decision_reason`, `title`, `agent_id`…).
//! - The answer on stdin is `{"type":"control_response","response":{"subtype":"success",
//!   "request_id":…,"response":<PermissionResult>}}`, where `PermissionResult` is
//!   `{"behavior":"allow","updatedInput"?,"updatedPermissions"?,"toolUseID"?}` or
//!   `{"behavior":"deny","message","interrupt"?,"toolUseID"?}`. The SDK adds `toolUseID`
//!   (the request's `tool_use_id`); so does this file. `updatedInput` is optional in 0.3.332;
//!   it is always sent, as older CLIs required it.
//! - Claude sends these only when started with `--permission-prompt-tool stdio` (the SDK
//!   passes `--permission-prompt-tool=stdio` whenever `canUseTool` is set). Prompts do not
//!   time out. Claude may withdraw one with `{"type":"control_cancel_request","request_id"}`.

//! Subagents and rate limits, checked the same day against the same SDK types (`sdk.d.ts`:
//! `SDKTaskStartedMessage`, `SDKTaskNotificationMessage`, `SDKAssistantMessage`) and the
//! subagents page of the docs:
//! - `{"type":"system","subtype":"task_started","task_id","tool_use_id"?,"description",
//!   "task_type"?,"ambient"?,"skip_transcript"?}`: `tool_use_id` is the `Agent` tool call that
//!   spawned it. Only `local_agent` tasks (or no `task_type`) are subagents; shell and monitor
//!   tasks, and ambient ones, are not shown as runs.
//! - A subagent's `assistant`/`user` lines carry `parent_tool_use_id` (that tool call's id)
//!   and `agent_id` (= its `task_id`); `can_use_tool` carries `agent_id` too.
//! - `{"type":"system","subtype":"task_notification","task_id","status":"completed"|"failed"|
//!   "stopped"}` ends it. `task_progress` and `task_updated` are not needed.
//! - `rate_limit_event.rate_limit_info` is what claude-agent-acp puts, unchanged, in
//!   `usage_update._meta["_claude/rateLimit"]` (`usage::parse_rate_limit` reads both).
//!   Fields that are missing are ignored, never an error.

//! `get_context_usage` with `{"detail":"summary"}` (CLI 2.1.332, 0 tokens, not logged in): the answer
//! has `categories` (`id`, `name`, `tokens`, `color`, `kind`: used/deferred/buffer/free),
//! `totalTokens`, `maxTokens`, `percentage`, `autoCompactThreshold`, `memoryFiles`, `mcpTools`
//! (both `[]` when none; item shapes not observed, read leniently) and a bulky `gridRows` that
//! is not forwarded. `message_start.message.usage` and `message_delta.usage.output_tokens`
//! (cumulative per message) feed `_tg/progress`.

//! `--resume <id>`, checked the same way (CLI 2.1.332, an `initialize` only, 0 tokens): for a
//! conversation saved under `~/.claude/projects/*/<id>.jsonl` (any project folder, not only
//! the one of the working directory), every line reports `session_id` `<id>`, so
//! `load_session` can compare. For one that is not there, Claude prints an error `result`
//! (`errors: ["No conversation found with session ID: <id>"]`, `session_id` `<id>`) and exits
//! 1; that is a failure to start, never an opened session. A new process cannot be asked to
//! fall back, so `start_task` checks the file first (`session_saved`) and, when it is
//! missing, opens a new session told the recap instead; when Claude refuses a conversation
//! whose file is there, `start_task` sees it before `drive_session` (`refused_resume`) and
//! launches again without `--resume`.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot, watch};

use crate::acp::client::{ClientHandler, REQUEST_ID_KEY, WITHDRAW_PERMISSION};
use crate::acp::conn::{AgentConn, BoxFuture};
use crate::tasks::session::Approval;

const SETUP_TIMEOUT: Duration = Duration::from_secs(30);
/// A subagent's running token totals (`count_subagent`), read by `TaskSession::subagent_event`.
pub const SUB_USAGE: &str = "_tg/usage";
const STOPPED: &str = "Claude đã dừng trước khi hoàn tất yêu cầu.";
/// What the model reads when a tool call is refused, whoever refused it.
const REFUSED: &str = "Người dùng đã từ chối.";
/// A tool's output in the log is cut to its last characters: a `cat` of a huge file would
/// otherwise go whole into every event, the SQLite history and the UI.
const TOOL_TEXT_LIMIT: usize = 20_000;

/// Claude's permission mode that asks before running a tool (`Approval::Ask`).
const ASK_MODE: &str = "default";

/// Claude's permission mode for the app's: Chỉ hỏi is `plan`, Tự động `acceptEdits`. Used at
/// launch (`--permission-mode`) and between turns (`set_permission_mode`).
pub fn permission_mode(approval: Approval) -> &'static str {
    match approval { Approval::Deny => "plan", Approval::Auto => "acceptEdits", Approval::Ask => ASK_MODE }
}

/// Claude's settings folder: `CLAUDE_CONFIG_DIR`, else `~/.claude`.
fn config_dir() -> Option<std::path::PathBuf> {
    match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|d| !d.is_empty()) {
        Some(dir) => Some(dir.into()),
        None => crate::agents::detect::home_dir().map(|home| Path::new(&home).join(".claude")),
    }
}

/// Whether `claude --resume <id>` can find this conversation on this machine. When the
/// settings folder is unknown, Claude itself decides.
pub fn session_saved(id: &str) -> bool {
    config_dir().is_none_or(|config| session_saved_in(&config, id))
}

/// As `session_saved`, in an account's own folder (`accounts`) when it has one.
pub fn session_saved_for(config: Option<&Path>, id: &str) -> bool {
    match config { Some(config) => session_saved_in(config, id), None => session_saved(id) }
}

/// `<config>/projects/<any project>/<id>.jsonl` exists: Claude finds a session by id in
/// every project folder, not only the working directory's.
fn session_saved_in(config: &Path, id: &str) -> bool {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') { return false; }
    let Ok(projects) = std::fs::read_dir(config.join("projects")) else { return false };
    projects.flatten().any(|project| project.path().join(format!("{id}.jsonl")).is_file())
}

/// The session id Claude reports on its first lines, whether stdout has closed, and why
/// Claude gave up before any turn (an error `result` while none was asked, e.g. `--resume`
/// of a conversation it cannot find).
#[derive(Clone, Default)]
struct SessionState { id: Option<String>, closed: bool, failed: Option<String> }

pub struct ClaudeConn {
    /// Lines for stdin; `None` once `close()` dropped it, which closes stdin.
    writer: Mutex<Option<mpsc::UnboundedSender<Vec<u8>>>>,
    /// Control requests sent to Claude, by `request_id`, waiting for their `control_response`.
    pending: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    session: watch::Sender<SessionState>,
    /// The running turn, answered by its `result` (or dropped when stdout closes).
    turn: Mutex<Option<oneshot::Sender<Result<Value, String>>>>,
    /// The running turn was interrupted: its `result` ends it as `cancelled`.
    interrupted: AtomicBool,
    /// `can_use_tool` requests the handler is still deciding; Claude may withdraw them.
    asking: Mutex<HashSet<String>>,
    /// `configOptions` as ACP adapters report them (`model`), from `initialize`.
    config: Mutex<Value>,
    /// What `initialize` answered: asked once (`start_task` checks a resumed launch before
    /// `drive_session` initializes it again).
    init: Mutex<Option<Value>>,
    /// The context window figures of the latest top-level answer: tokens used, model.
    context: Mutex<(Option<u64>, Option<String>)>,
    /// The `used` and `size` of the last `usage_update`, which a rate limit update repeats.
    last_usage: Mutex<(u64, u64)>,
    /// Subagents Claude announced: the ids that name one (`task_id`, the spawning `tool_use_id`)
    /// to its `task_id`, which is its session id for `TaskSession`.
    subagents: Mutex<HashMap<String, String>>,
    /// Tokens of the running turn, from the stream (`_tg/progress`).
    progress: Mutex<Progress>,
    /// When `get_context_usage` was last asked: `refresh_context` waits `CONTEXT_EVERY`.
    context_asked: Mutex<Option<std::time::Instant>>,
    /// The id passed as `--session-id`, taken as the session's once `initialize` succeeds.
    preset: Mutex<Option<String>>,
    /// Tokens of each subagent (`task_id`), by message id: a message's `assistant` lines
    /// repeat its usage once per content block, so the last one per id counts.
    sub_usage: Mutex<HashMap<String, HashMap<String, [u64; 3]>>>,
    /// Task list built from Claude's `TodoWrite`, `TaskCreate` and `TaskUpdate` tool calls,
    /// forwarded as ACP `plan` updates so the checklist card appears with zero extra tokens.
    plan_tasks: Mutex<Vec<PlanTask>>,
    handler: Arc<dyn ClientHandler>,
}

#[derive(Clone, Debug)]
struct PlanTask { id: String, content: String, status: String }

/// The `--session-id` of a `claude -p` command line (`AgentKind::native_args`, new sessions).
pub fn preset_session(args: &[String]) -> Option<String> {
    args.windows(2).find(|w| w[0] == "--session-id").map(|w| w[1].clone())
}

/// Live counts of a turn: input (cache writes in) and cache reads add up over its messages,
/// output of the message being written is cumulative (`message_delta`), so earlier messages'
/// output is folded into `done`.
#[derive(Default)]
struct Progress { input: u64, cached: u64, done: u64, current: u64 }

/// `refresh_context` is a no-op when the last request was this recent.
const CONTEXT_EVERY: Duration = Duration::from_secs(5);

impl ClaudeConn {
    /// Đọc stdout của `claude -p`, ghi stdin. `handler` nhận mọi thứ đã dịch sang ACP.
    pub fn start<R, W>(reader: R, writer: W, handler: Arc<dyn ClientHandler>) -> Arc<ClaudeConn>
    where
        R: AsyncRead + Unpin + Send + 'static,
        W: AsyncWrite + Unpin + Send + 'static,
    {
        let (lines, mut queued) = mpsc::unbounded_channel::<Vec<u8>>();
        tokio::spawn(async move {
            let mut writer = writer;
            while let Some(bytes) = queued.recv().await {
                if writer.write_all(&bytes).await.is_err() || writer.flush().await.is_err() { break; }
            }
            let _ = writer.shutdown().await;
        });
        let conn = Arc::new(ClaudeConn {
            writer: Mutex::new(Some(lines)),
            pending: Mutex::default(),
            session: watch::Sender::new(SessionState::default()),
            turn: Mutex::default(),
            interrupted: AtomicBool::new(false),
            asking: Mutex::default(),
            config: Mutex::new(Value::Null),
            init: Mutex::default(),
            context: Mutex::default(),
            last_usage: Mutex::default(),
            subagents: Mutex::default(),
            progress: Mutex::default(),
            context_asked: Mutex::new(None),
            preset: Mutex::default(),
            sub_usage: Mutex::default(),
            plan_tasks: Mutex::default(),
            handler,
        });
        let reading = conn.clone();
        tokio::spawn(async move {
            // Bytes, not `lines()`: one line that is not UTF-8 is skipped instead of ending the reading.
            let mut reader = BufReader::new(reader);
            let mut line = Vec::new();
            while matches!(reader.read_until(b'\n', &mut line).await, Ok(n) if n > 0) {
                if let Ok(message) = serde_json::from_slice::<Value>(&line) { reading.dispatch(message); }
                line.clear();
            }
            reading.closed();
        });
        conn
    }

    fn send(&self, message: &Value) -> Result<(), String> {
        let mut bytes = serde_json::to_vec(message).map_err(|e| e.to_string())?;
        bytes.push(b'\n');
        let writer = self.writer.lock().unwrap();
        writer.as_ref().and_then(|w| w.send(bytes).ok()).ok_or_else(|| STOPPED.to_string())
    }

    /// Sends a control request and waits for the inner `response` of its answer.
    async fn control(&self, request: Value) -> Result<Value, String> {
        let id = uuid::Uuid::new_v4().to_string();
        let (reply, answer) = oneshot::channel();
        self.pending.lock().unwrap().insert(id.clone(), reply);
        if self.session.borrow().closed {
            self.pending.lock().unwrap().remove(&id);
            return Err("Claude đã dừng.".into());
        }
        if let Err(e) = self.send(&json!({ "type": "control_request", "request_id": id, "request": request })) {
            self.pending.lock().unwrap().remove(&id);
            return Err(e);
        }
        let response = match tokio::time::timeout(SETUP_TIMEOUT, answer).await {
            Ok(Ok(response)) => response,
            Ok(Err(_)) => return Err("Claude đã dừng trước khi trả lời.".into()),
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                return Err(format!("Claude không trả lời sau {} giây.", SETUP_TIMEOUT.as_secs()));
            }
        };
        if response["subtype"] == "success" { return Ok(response["response"].clone()); }
        Err(response["error"].as_str().unwrap_or("lỗi không rõ").to_string())
    }

    /// A control request nobody waits for (its answer finds no `pending` entry and is ignored).
    fn fire(&self, request: Value) -> Result<(), String> {
        let id = uuid::Uuid::new_v4().to_string();
        self.send(&json!({ "type": "control_request", "request_id": id, "request": request }))
    }

    /// The session id from Claude's first lines, waiting up to `SETUP_TIMEOUT`.
    pub(crate) async fn session_id(&self) -> Result<String, String> {
        let mut state = self.session.subscribe();
        let seen = tokio::time::timeout(SETUP_TIMEOUT, state.wait_for(|s| s.id.is_some() || s.closed)).await
            .map_err(|_| format!("Claude không báo mã phiên sau {} giây.", SETUP_TIMEOUT.as_secs()))?
            .map_err(|_| "Claude đã dừng trước khi mở phiên.".to_string())?
            .clone();
        if let Some(failed) = seen.failed { return Err(failed); }
        seen.id.ok_or_else(|| "Claude đã dừng trước khi mở phiên.".to_string())
    }

    /// The id this launch was given (`--session-id`). Claude prints no line with it before the
    /// first message unless a SessionStart hook runs, so without this `new_session` would wait
    /// `SETUP_TIMEOUT` and fail on a machine with no hooks. Taken once `initialize` succeeds.
    pub fn expect_session(&self, id: Option<String>) { *self.preset.lock().unwrap() = id; }

    /// Why Claude stopped before any turn, if it said.
    pub(crate) fn startup_error(&self) -> Option<String> { self.session.borrow().failed.clone() }

    fn update(&self, update: Value) { self.update_in(None, update) }

    /// An update for a subagent's session (`Some(task_id)`) or the main one.
    fn update_in(&self, subagent: Option<&str>, update: Value) {
        let session = subagent.map(str::to_string).or_else(|| self.session.borrow().id.clone());
        self.handler.on_notification("session/update", json!({ "sessionId": session, "update": update }));
    }

    /// `_tg/progress` from the stream events of the main agent: `message_start` carries the
    /// input of one model call, `message_delta` its output so far. `inputTokens` follows the
    /// usage convention (cache writes in, cache reads apart in `cachedInputTokens`).
    fn count_tokens(&self, event: &Value) {
        let report = {
            let mut p = self.progress.lock().unwrap();
            match event["type"].as_str() {
                Some("message_start") => {
                    let u = &event["message"]["usage"];
                    let n = |k: &str| u[k].as_u64().unwrap_or(0);
                    p.done += p.current;
                    p.current = 0;
                    p.input += n("input_tokens") + n("cache_creation_input_tokens");
                    p.cached += n("cache_read_input_tokens");
                }
                Some("message_delta") => match event["usage"]["output_tokens"].as_u64() {
                    Some(out) => p.current = out,
                    None => return,
                },
                _ => return,
            }
            json!({ "inputTokens": p.input, "cachedInputTokens": p.cached, "outputTokens": p.done + p.current })
        };
        self.handler.on_notification("_tg/progress", report);
    }

    /// Asks Claude for its context table (`get_context_usage`, summary: no API call, 0 tokens)
    /// and passes the answer on as `_tg/context`. A failed request is dropped: the table is
    /// only a display.
    fn ask_context(self: &Arc<Self>) {
        *self.context_asked.lock().unwrap() = Some(std::time::Instant::now());
        let conn = self.clone();
        // Not `tokio::spawn`: a Tauri command may call this from a thread with no runtime.
        tauri::async_runtime::spawn(async move {
            if let Ok(table) = conn.control(json!({ "subtype": "get_context_usage", "detail": "summary" })).await {
                conn.handler.on_notification("_tg/context", table);
            }
        });
    }

    fn dispatch(self: &Arc<Self>, message: Value) {
        // Recorded with the id it carries, in one change: whoever waits for the id sees both.
        let failed = (message["type"] == "result" && message["is_error"] == true && self.turn.lock().unwrap().is_none())
            .then(|| startup_failure(&message));
        let id = message["session_id"].as_str().filter(|id| !id.is_empty());
        if id.is_some() || failed.is_some() {
            self.session.send_if_modified(|s| {
                let mut changed = false;
                if let (None, Some(id)) = (&s.id, id) { s.id = Some(id.to_string()); changed = true; }
                if let (None, Some(failed)) = (&s.failed, &failed) { s.failed = Some(failed.clone()); changed = true; }
                changed
            });
        }
        match message["type"].as_str() {
            Some("control_response") => {
                let response = &message["response"];
                let waiting = response["request_id"].as_str().and_then(|id| self.pending.lock().unwrap().remove(id));
                if let Some(waiting) = waiting { let _ = waiting.send(response.clone()); }
            }
            Some("control_cancel_request") => {
                if let Some(id) = message["request_id"].as_str() {
                    if self.asking.lock().unwrap().remove(id) {
                        self.handler.on_notification(WITHDRAW_PERMISSION, json!({ "requestId": id }));
                    }
                }
            }
            Some("control_request") if message["request"]["subtype"] == "can_use_tool" => self.can_use_tool(&message),
            // Subagent output (`parent_tool_use_id`) belongs to its own run, not this reply.
            Some("stream_event") if matches!(self.owner(&message), Owner::Main) => {
                let event = &message["event"];
                self.count_tokens(event);
                if event["type"] == "content_block_delta" && event["delta"]["type"] == "text_delta" {
                    if let Some(text) = event["delta"]["text"].as_str() {
                        self.update(json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": text } }));
                    }
                }
            }
            Some("assistant") => match self.owner(&message) {
                Owner::Main => {
                    let answer = &message["message"];
                    if answer["usage"].is_object() {
                        *self.context.lock().unwrap() = (Some(tokens(&answer["usage"])), answer["model"].as_str().map(str::to_string));
                    }
                    for block in blocks(answer, "tool_use") {
                        if let Some(plan) = self.plan_update(block) { self.update(plan); }
                        let mut call = tool_call_of(block);
                        call["sessionUpdate"] = json!("tool_call");
                        self.update(call);
                    }
                }
                // A subagent has no streamed text: its whole message arrives here.
                Owner::Sub(id) => {
                    self.count_subagent(&id, &message["message"]);
                    for block in blocks(&message["message"], "text") {
                        if let Some(text) = block["text"].as_str().filter(|t| !t.is_empty()) {
                            self.update_in(Some(&id), json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": text } }));
                        }
                    }
                    for block in blocks(&message["message"], "tool_use") {
                        let mut call = tool_call_of(block);
                        call["sessionUpdate"] = json!("tool_call");
                        self.update_in(Some(&id), call);
                    }
                }
                Owner::Unknown => {}
            },
            Some("user") => {
                let target = match self.owner(&message) { Owner::Main => None, Owner::Sub(id) => Some(id), Owner::Unknown => return };
                for block in blocks(&message["message"], "tool_result") {
                    self.update_in(target.as_deref(), tool_call_update_of(block));
                }
            }
            Some("system") => self.system(&message),
            Some("rate_limit_event") => self.rate_limit(&message["rate_limit_info"]),
            Some("result") => self.result(&message),
            _ => {}
        }
    }

    /// Translates Claude's `TodoWrite`, `TaskCreate` and `TaskUpdate` tool calls into an ACP
    /// `plan` update (`entries: [{ content, status }]`), matching claude-agent-acp.
    fn plan_update(&self, tool_use: &Value) -> Option<Value> {
        let name = tool_use["name"].as_str()?;
        let input = &tool_use["input"];
        let norm_status = |s: Option<&str>| match s {
            Some("completed" | "done") => "completed",
            Some("in_progress") => "in_progress",
            _ => "pending",
        };
        let mut tasks = self.plan_tasks.lock().unwrap();
        match name {
            "TodoWrite" => {
                let items = input["todos"].as_array()?;
                tasks.clear();
                for (i, item) in items.iter().enumerate() {
                    let Some(content) = item["content"].as_str().map(str::trim).filter(|s| !s.is_empty()) else { continue };
                    let id = item["id"].as_str().map(str::to_string).unwrap_or_else(|| (i + 1).to_string());
                    tasks.push(PlanTask { id, content: content.to_string(), status: norm_status(item["status"].as_str()).to_string() });
                }
            }
            "TaskCreate" => {
                let content = input["subject"].as_str().or_else(|| input["description"].as_str()).map(str::trim).filter(|s| !s.is_empty())?;
                let id = (tasks.len() + 1).to_string();
                tasks.push(PlanTask { id, content: content.to_string(), status: "pending".to_string() });
            }
            "TaskUpdate" => {
                let id = input["taskId"].as_str().map(str::to_string).or_else(|| input["taskId"].as_u64().map(|n| n.to_string()))?;
                if input["status"].as_str() == Some("deleted") {
                    tasks.retain(|t| t.id != id);
                } else if let Some(task) = tasks.iter_mut().find(|t| t.id == id) {
                    if let Some(status) = input["status"].as_str() { task.status = norm_status(Some(status)).to_string(); }
                    if let Some(subject) = input["subject"].as_str().map(str::trim).filter(|s| !s.is_empty()) { task.content = subject.to_string(); }
                } else {
                    return None;
                }
            }
            _ => return None,
        }
        let entries: Vec<Value> = tasks.iter().map(|t| json!({ "content": t.content, "status": t.status })).collect();
        Some(json!({ "sessionUpdate": "plan", "entries": entries }))
    }

    /// A subagent's tokens so far as `_tg/usage` on its session: the result's `usage` holds the
    /// main agent's only, so without this a subagent's calls never reach the ledger.
    fn count_subagent(&self, id: &str, answer: &Value) {
        let (Some(message), true) = (answer["id"].as_str(), answer["usage"].is_object()) else { return };
        let u = &answer["usage"];
        let n = |k: &str| u[k].as_u64().unwrap_or(0);
        let counts = [n("input_tokens") + n("cache_creation_input_tokens"), n("cache_read_input_tokens"), n("output_tokens")];
        let total = {
            let mut all = self.sub_usage.lock().unwrap();
            let messages = all.entry(id.to_string()).or_default();
            if messages.get(message) == Some(&counts) { return; }
            messages.insert(message.to_string(), counts);
            messages.values().fold([0u64; 3], |a, c| [a[0] + c[0], a[1] + c[1], a[2] + c[2]])
        };
        self.update_in(Some(id), json!({ "sessionUpdate": SUB_USAGE, "inputTokens": total[0], "cachedReadTokens": total[1], "outputTokens": total[2] }));
    }

    /// Whose line this is: a subagent's (by `agent_id`, else the tool call that spawned it) or the main agent's.
    fn owner(&self, message: &Value) -> Owner {
        if let Some(agent) = message["agent_id"].as_str().filter(|a| !a.is_empty()) {
            self.open_subagent(agent, None);
            return Owner::Sub(agent.to_string());
        }
        match message["parent_tool_use_id"].as_str().filter(|p| !p.is_empty()) {
            None => Owner::Main,
            Some(tool) => self.subagents.lock().unwrap().get(tool).cloned().map_or(Owner::Unknown, Owner::Sub),
        }
    }

    /// Announces a subagent to `TaskSession` (which opens its nested run) unless it already did.
    fn open_subagent(&self, task: &str, title: Option<&str>) {
        if self.subagents.lock().unwrap().insert(task.to_string(), task.to_string()).is_some() { return; }
        self.subagent_state(task, "running", title);
    }

    fn subagent_state(&self, task: &str, state: &str, title: Option<&str>) {
        let mut update = json!({ "sessionUpdate": "subagent_update", "sessionId": task, "state": { "state": state } });
        if let Some(title) = title { update["title"] = json!(title); }
        self.update(update);
    }

    /// `task_started` and `task_notification`: a subagent's start and end.
    fn system(&self, message: &Value) {
        let Some(task) = message["task_id"].as_str().filter(|t| !t.is_empty()) else { return };
        match message["subtype"].as_str() {
            Some("task_started") => {
                let subagent = message["task_type"].as_str().is_none_or(|t| t == "local_agent");
                if !subagent || message["ambient"] == true || message["skip_transcript"] == true { return; }
                {
                    let mut known = self.subagents.lock().unwrap();
                    known.insert(task.to_string(), task.to_string());
                    if let Some(tool) = message["tool_use_id"].as_str().filter(|t| !t.is_empty()) { known.insert(tool.to_string(), task.to_string()); }
                }
                self.subagent_state(task, "running", message["description"].as_str().filter(|d| !d.is_empty()));
            }
            Some("task_notification") => {
                if self.subagents.lock().unwrap().contains_key(task) { self.subagent_state(task, "idle", None); }
            }
            _ => {}
        }
    }

    /// The plan's limit windows, as claude-agent-acp reports them: on a `usage_update`
    /// that repeats the last `used` and `size`.
    fn rate_limit(&self, info: &Value) {
        if !info.is_object() { return; }
        let (used, size) = *self.last_usage.lock().unwrap();
        self.update(json!({ "sessionUpdate": "usage_update", "used": used, "size": size, "_meta": { "_claude/rateLimit": info } }));
    }

    /// Claude asks before running a tool: the handler decides as for an ACP adapter's
    /// `session/request_permission` (cards, Chỉ hỏi, the forbidden list), then the answer
    /// goes back as the `control_response` of that request.
    fn can_use_tool(self: &Arc<Self>, message: &Value) {
        let Some(request_id) = message["request_id"].as_str().map(str::to_string) else { return };
        let request = &message["request"];
        let input = if request["input"].is_object() { request["input"].clone() } else { json!({}) };
        let tool_use_id = request["tool_use_id"].as_str().unwrap_or_default().to_string();
        let tool_call = tool_call_of(&json!({ "id": tool_use_id, "name": request["tool_name"], "input": input }));
        let params = json!({
            "sessionId": self.session.borrow().id,
            REQUEST_ID_KEY: request_id,
            "toolCall": tool_call,
            "options": [
                { "optionId": "allow", "kind": "allow_once", "name": "Cho phép" },
                { "optionId": "allow_always", "kind": "allow_always", "name": "Luôn cho phép" },
                { "optionId": "reject", "kind": "reject_once", "name": "Từ chối" },
            ],
        });
        self.asking.lock().unwrap().insert(request_id.clone());
        let answer = self.handler.on_request("session/request_permission".into(), params);
        let conn = self.clone();
        tokio::spawn(async move {
            let chosen = match answer.await {
                Ok(outcome) if outcome["outcome"]["outcome"] == "selected" => outcome["outcome"]["optionId"].as_str().map(str::to_string),
                _ => None,
            };
            // Withdrawn meanwhile: Claude no longer waits for an answer, and a late one would be stray.
            if !conn.asking.lock().unwrap().remove(&request_id) { return; }
            let decision = match chosen.as_deref() {
                Some("allow" | "allow_always") => json!({ "behavior": "allow", "updatedInput": input, "toolUseID": tool_use_id }),
                _ => json!({ "behavior": "deny", "message": REFUSED, "toolUseID": tool_use_id }),
            };
            // Claude may have exited meanwhile: nobody is left to answer.
            let _ = conn.send(&json!({
                "type": "control_response",
                "response": { "subtype": "success", "request_id": request_id, "response": decision },
            }));
        });
    }

    fn result(self: &Arc<Self>, result: &Value) {
        let (used, model) = self.context.lock().unwrap().clone();
        let mut usage = json!({ "sessionUpdate": "usage_update", "used": used.unwrap_or_else(|| tokens(&result["usage"])) });
        if let Some(size) = context_window(&result["modelUsage"], model.as_deref()) { usage["size"] = json!(size); }
        // Claude adds the cost up over the session, as `usage_update` carries it.
        if let Some(cost) = result["total_cost_usd"].as_f64() { usage["cost"] = json!({ "amount": cost, "currency": "USD" }); }
        *self.last_usage.lock().unwrap() = (usage["used"].as_u64().unwrap_or(0), usage["size"].as_u64().unwrap_or(0));
        self.update(usage);

        let interrupted = self.interrupted.swap(false, Ordering::SeqCst);
        let Some(turn) = self.turn.lock().unwrap().take() else { return };
        let _ = turn.send(turn_end(result, interrupted));
        // Once the turn is handed over: the table shows the context as the turn left it.
        self.ask_context();
    }

    fn closed(&self) {
        self.session.send_modify(|s| s.closed = true);
        self.pending.lock().unwrap().clear();
        if let Some(turn) = self.turn.lock().unwrap().take() { let _ = turn.send(Err(STOPPED.into())); }
        self.handler.on_closed();
    }
}

/// Whose line a message is.
enum Owner {
    Main,
    /// A subagent, by its `task_id`.
    Sub(String),
    /// A subagent's line that names no subagent announced: dropped.
    Unknown,
}

/// Frees the turn slot when `prompt_turn` is dropped mid-turn (its caller gave up): otherwise
/// every later prompt would be refused as "busy". An interrupted turn clears it as well.
struct TurnSlot<'a> { conn: &'a ClaudeConn, armed: bool }

impl Drop for TurnSlot<'_> {
    fn drop(&mut self) {
        if !self.armed { return; }
        self.conn.turn.lock().unwrap().take();
        self.conn.interrupted.store(false, Ordering::SeqCst);
    }
}

/// What an error `result` that came before any turn says, for the run's log.
fn startup_failure(result: &Value) -> String {
    let detail = result["errors"].as_array().and_then(|e| e.first()).and_then(Value::as_str)
        .or_else(|| result["result"].as_str()).unwrap_or("lỗi không rõ");
    format!("Claude dừng khi đang mở phiên: {detail}")
}

/// The content blocks of one type in a message (`message.content` may also be a plain string).
fn blocks<'a>(message: &'a Value, kind: &'a str) -> impl Iterator<Item = &'a Value> + 'a {
    message["content"].as_array().into_iter().flatten().filter(move |b| b["type"] == kind)
}

/// An ACP `tool_call` (without `sessionUpdate`) for one of Claude's `tool_use` blocks, with
/// the kinds and titles of claude-agent-acp's `toolInfoFromToolUse`, so `policy::tool_info`
/// and the UI read it as they read the adapter's. `_meta.claudeCode.toolName` is the tool's
/// real name, which the policy trusts over the title (tg-bridge tools).
pub fn tool_call_of(tool_use: &Value) -> Value {
    let name = tool_use["name"].as_str().unwrap_or_default();
    let input = if tool_use["input"].is_object() { tool_use["input"].clone() } else { json!({}) };
    let text = |key: &str| input[key].as_str().filter(|v| !v.is_empty()).map(str::to_string);
    // Since CLI 2.1.280 Write also takes `path` (the adapter's `normalizeWriteInput`).
    let file = text("file_path").or_else(|| if name == "Write" { text("path") } else { None });
    let diff = |old: &Value, new: &Value| json!({ "type": "diff", "path": file, "oldText": old.as_str().filter(|o| !o.is_empty()), "newText": new.as_str().unwrap_or_default() });
    let (kind, title, content) = match name {
        "Bash" | "PowerShell" => ("execute", text("command").unwrap_or_else(|| "Terminal".into()), None),
        "Read" => ("read", file.as_ref().map_or_else(|| "Read File".into(), |f| format!("Read {f}")), None),
        "Edit" => ("edit", file.as_ref().map_or_else(|| "Edit".into(), |f| format!("Edit {f}")),
            file.as_ref().map(|_| vec![diff(&input["old_string"], &input["new_string"])])),
        "MultiEdit" => ("edit", file.as_ref().map_or_else(|| "Edit".into(), |f| format!("Edit {f}")),
            file.as_ref().map(|_| input["edits"].as_array().into_iter().flatten().map(|e| diff(&e["old_string"], &e["new_string"])).collect())),
        "Write" => {
            let body = ["content", "file_text", "file_content"].iter().map(|k| &input[*k]).find(|v| v.is_string()).cloned().unwrap_or(json!(""));
            ("edit", file.as_ref().map_or_else(|| "Preparing file…".into(), |f| format!("Write {f}")),
                file.as_ref().map(|_| vec![diff(&Value::Null, &body)]))
        }
        "Grep" => {
            let mut title = "grep".to_string();
            if let Some(pattern) = text("pattern") { title.push_str(&format!(" \"{pattern}\"")); }
            if let Some(path) = text("path").or_else(|| text("file_path")) { title.push_str(&format!(" {path}")); }
            ("search", title, None)
        }
        "Glob" => {
            let parts: Vec<String> = ["path", "pattern"].iter().filter_map(|k| text(k)).map(|p| format!("`{p}`")).collect();
            ("search", std::iter::once("Find".to_string()).chain(parts).collect::<Vec<_>>().join(" "), None)
        }
        "WebFetch" => ("fetch", text("url").map_or_else(|| "Fetch".into(), |u| format!("Fetch {u}")), None),
        "WebSearch" => ("fetch", text("query").map_or_else(|| "Web search".into(), |q| format!("Search \"{q}\"")), None),
        _ => ("other", if name.is_empty() { "tool".into() } else { name.to_string() }, None),
    };
    let mut call = json!({
        "toolCallId": tool_use["id"],
        "title": title,
        "kind": kind,
        "status": "in_progress",
        "rawInput": input,
        "_meta": { "claudeCode": { "toolName": name } },
    });
    if let Some(content) = content { call["content"] = Value::Array(content); }
    if let (Some(path), true) = (&file, matches!(kind, "read" | "edit")) { call["locations"] = json!([{ "path": path }]); }
    call
}

/// The ACP `tool_call_update` for one of Claude's `tool_result` blocks: its text, cut to the
/// last `TOOL_TEXT_LIMIT` characters.
fn tool_call_update_of(result: &Value) -> Value {
    let text = match &result["content"] {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts.iter().filter(|p| p["type"] == "text").filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    };
    json!({
        "sessionUpdate": "tool_call_update",
        "toolCallId": result["tool_use_id"],
        "status": if result["is_error"] == true { "failed" } else { "completed" },
        "content": [{ "type": "content", "content": { "type": "text", "text": tail(&text, TOOL_TEXT_LIMIT) } }],
    })
}

/// The last `limit` characters of `text`, after "…" when something was cut.
fn tail(text: &str, limit: usize) -> String {
    let count = text.chars().count();
    if count <= limit { return text.to_string(); }
    let start = text.char_indices().nth(count - limit).map_or(0, |(i, _)| i);
    format!("…{}", &text[start..])
}

/// Tokens of one usage object: Anthropic's `input_tokens` leaves out the cache counters.
fn tokens(usage: &Value) -> u64 {
    ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]
        .iter().filter_map(|k| usage[*k].as_u64()).sum()
}

/// `contextWindow` of the model that answered last, else of any model in `modelUsage`.
fn context_window(model_usage: &Value, model: Option<&str>) -> Option<u64> {
    let all = model_usage.as_object()?;
    let matching = model.and_then(|m| all.iter().find(|(k, _)| k.starts_with(m) || m.starts_with(k.as_str())));
    matching.into_iter().chain(all.iter())
        .find_map(|(_, u)| u["contextWindow"].as_u64().filter(|w| *w > 0))
}

/// How a `result` ends the turn, as claude-agent-acp's `resultEnd` reads it. `usage` is
/// this turn's own (`modelUsage` and `total_cost_usd` add up over the session).
fn turn_end(result: &Value, interrupted: bool) -> Result<Value, String> {
    let subtype = result["subtype"].as_str().unwrap_or("success");
    let stop = if interrupted {
        "cancelled"
    } else if result["stop_reason"] == "refusal" {
        "refusal"
    } else if subtype == "error_max_turns" {
        "max_turn_requests"
    } else if result["stop_reason"] == "max_tokens" {
        "max_tokens"
    } else if result["is_error"] == true || subtype.starts_with("error") {
        let errors: Vec<&str> = result["errors"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let text = result["result"].as_str().filter(|t| !t.is_empty()).map(str::to_string)
            .unwrap_or_else(|| if errors.is_empty() { subtype.to_string() } else { errors.join(", ") });
        return Err(format!("Claude báo lỗi: {text}"));
    } else {
        "end_turn"
    };
    let u = &result["usage"];
    let n = |k: &str| u[k].as_u64().unwrap_or(0);
    Ok(json!({
        "stopReason": stop,
        "usage": {
            "inputTokens": n("input_tokens"),
            "outputTokens": n("output_tokens"),
            "cachedReadTokens": n("cache_read_input_tokens"),
            "cachedWriteTokens": n("cache_creation_input_tokens"),
        },
    }))
}

/// `available_commands_update` from the commands of `initialize`. Descriptions keep
/// Claude's ` (project)`/` (user)` suffix, as claude-agent-acp passes them on.
fn commands_update(commands: &Value) -> Value {
    let listed: Vec<Value> = commands.as_array().into_iter().flatten().filter_map(|c| {
        let name = c["name"].as_str().filter(|n| !n.is_empty() && !n.contains(char::is_whitespace))?;
        let hint = c["argumentHint"].as_str().filter(|h| !h.is_empty());
        Some(json!({ "name": name, "description": c["description"].as_str().unwrap_or(""), "input": hint.map(|h| json!({ "hint": h })) }))
    }).collect();
    json!({ "sessionUpdate": "available_commands_update", "availableCommands": listed })
}

/// The `model` select of ACP `configOptions`, from the models of `initialize`.
fn model_options(models: &Value) -> Value {
    let options: Vec<Value> = models.as_array().into_iter().flatten().filter_map(|m| {
        let value = m["value"].as_str()?;
        Some(json!({ "value": value, "name": m["displayName"].as_str().unwrap_or(value) }))
    }).collect();
    if options.is_empty() { return Value::Null; }
    let current = if options.iter().any(|o| o["value"] == "default") { json!("default") } else { options[0]["value"].clone() };
    json!([{ "id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": current, "options": options }])
}

impl AgentConn for ClaudeConn {
    fn initialize(&self) -> BoxFuture<'_, Result<Value, String>> {
        Box::pin(async move {
            if let Some(init) = self.init.lock().unwrap().clone() { return Ok(init); }
            // No hooks and no SDK MCP servers: Claude would then send `hook_callback`,
            // `mcp_message` or `elicitation` requests, which this connection does not answer.
            let init = self.control(json!({ "subtype": "initialize" })).await
                .map_err(|e| self.startup_error().unwrap_or_else(|| format!("Claude không khởi tạo được: {e}")))?;
            if let Some(preset) = self.preset.lock().unwrap().clone() {
                self.session.send_if_modified(|s| s.id.is_none().then(|| s.id = Some(preset)).is_some());
            }
            *self.config.lock().unwrap() = model_options(&init["models"]);
            self.update(commands_update(&init["commands"]));
            let answer = json!({ "agentCapabilities": { "loadSession": true, "promptCapabilities": { "image": true, "embeddedContext": true } } });
            *self.init.lock().unwrap() = Some(answer.clone());
            Ok(answer)
        })
    }

    /// Claude starts its session on launch; the id comes on its first lines.
    fn new_session<'a>(&'a self, _cwd: &'a Path, _mcp: Value) -> BoxFuture<'a, Result<String, String>> {
        Box::pin(self.session_id())
    }

    /// The session was reopened at launch (`--resume`): nothing to send, only to check that
    /// Claude reports the very id (it does for a saved conversation; see the header). A
    /// different id leaves the process open on that session: `drive_session` notes it and
    /// goes on with `new_session` and the recap.
    fn load_session<'a>(&'a self, session_id: &'a str, _cwd: &'a Path, _mcp: Value) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let running = self.session_id().await?;
            if running == session_id { Ok(()) } else { Err(format!("Claude đang mở phiên {running}, không phải {session_id}.")) }
        })
    }

    fn prompt_turn<'a>(&'a self, _session_id: &'a str, text: &'a str) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            let (reply, answer) = oneshot::channel();
            {
                let mut turn = self.turn.lock().unwrap();
                if turn.is_some() { return Err("Claude đang trả lời một yêu cầu khác.".into()); }
                if self.session.borrow().closed { return Err(STOPPED.into()); }
                // Before the slot is filled: a `cancel` (which needs the slot) lands after this, never between.
                self.interrupted.store(false, Ordering::SeqCst);
                *turn = Some(reply);
                *self.progress.lock().unwrap() = Progress::default();
            }
            let mut slot = TurnSlot { conn: self, armed: true };
            let line = json!({ "type": "user", "message": { "role": "user", "content": crate::system::attachments::claude_content(text) } });
            self.send(&line)?;
            let outcome = answer.await.unwrap_or_else(|_| Err(STOPPED.into()));
            // `result()` or `closed()` already took the slot; the guard must not touch the next turn's.
            slot.armed = false;
            outcome
        })
    }

    /// Asks Claude to stop the turn; its `result` then ends the turn as `cancelled`. With no turn
    /// running it does nothing, so a late press of Dừng cannot mislabel the next turn.
    fn cancel(&self, _session_id: &str) -> Result<(), String> {
        if self.turn.lock().unwrap().is_none() { return Ok(()); }
        self.interrupted.store(true, Ordering::SeqCst);
        self.fire(json!({ "subtype": "interrupt" }))
    }

    fn config_options(&self) -> Value { self.config.lock().unwrap().clone() }

    fn set_config_option<'a>(&'a self, _session_id: &'a str, config_id: &'a str, value: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            if config_id != "model" { return Err(format!("Chưa đổi được {config_id} của Claude qua kết nối này.")); }
            self.control(json!({ "subtype": "set_model", "model": value })).await
                .map_err(|e| format!("Claude không đổi được model: {e}"))?;
            if let Some(options) = self.config.lock().unwrap().as_array_mut() {
                for option in options.iter_mut().filter(|o| o["id"] == "model") { option["currentValue"] = json!(value); }
            }
            Ok(())
        })
    }

    /// Claude's permission mode follows the app's (`permission_mode`).
    fn set_mode(&self, approval: Approval) -> Result<(), String> {
        self.fire(json!({ "subtype": "set_permission_mode", "mode": permission_mode(approval) }))
    }

    fn refresh_context(self: Arc<Self>) {
        let recent = self.context_asked.lock().unwrap().is_some_and(|t| t.elapsed() < CONTEXT_EVERY);
        if !recent && !self.session.borrow().closed { self.ask_context(); }
    }

    /// Closes stdin: Claude exits, and stdout closing ends any running turn.
    fn close(&self) { self.writer.lock().unwrap().take(); }
}


#[cfg(test)]
mod tests;
