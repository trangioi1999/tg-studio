use super::*;
use crate::acp::client::HandlerFuture;
use crate::acp::fake_claude::{self, fake_claude, ClaudeStep};
use crate::acp::conn::AgentConn;
use crate::agents::adapters::AgentKind;
use crate::tasks::session::Approval;
use serde_json::json;

#[derive(Default)]
struct Recorder { updates: Mutex<Vec<Value>>, notes: Mutex<Vec<(String, Value)>> }

impl ClientHandler for Recorder {
    fn on_notification(&self, method: &str, params: Value) {
        if method == "session/update" { self.updates.lock().unwrap().push(params["update"].clone()); }
        else { self.notes.lock().unwrap().push((method.to_string(), params)); }
    }
    fn on_request(&self, method: String, _params: Value) -> HandlerFuture {
        Box::pin(async move { Err(crate::acp::client::method_not_found(&method)) })
    }
    fn on_closed(&self) {}
}

impl Recorder {
    fn of(&self, kind: &str) -> Vec<Value> {
        self.updates.lock().unwrap().iter().filter(|u| u["sessionUpdate"] == kind).cloned().collect()
    }
}

async fn open(steps: Vec<ClaudeStep>) -> (Arc<ClaudeConn>, Arc<Recorder>, String) {
    let recorder = Arc::new(Recorder::default());
    let (reader, writer, _log) = fake_claude(steps);
    let conn = ClaudeConn::start(reader, writer, recorder.clone());
    conn.initialize().await.unwrap();
    let id = conn.new_session(Path::new("/tmp"), json!([])).await.unwrap();
    (conn, recorder, id)
}

fn result(stop: &'static str) -> ClaudeStep {
    ClaudeStep::Result { stop, usage: json!({"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":2,"cache_creation_input_tokens":1}), cost: 0.01 }
}

/// Claude CLI 2.1.336 with no SessionStart hook (a fresh install, e.g. on Linux) prints no
/// line with `session_id` before the first message: the id given as `--session-id` is
/// taken once `initialize` answers, instead of waiting `SETUP_TIMEOUT` and failing.
#[tokio::test]
async fn claude_conn_takes_the_preset_id_without_hooks() {
    let (ours, theirs) = tokio::io::duplex(1 << 16);
    let (reader, writer) = tokio::io::split(ours);
    let (cli_in, mut cli_out) = tokio::io::split(theirs);
    tokio::spawn(async move {
        let mut lines = BufReader::new(cli_in).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let message: Value = serde_json::from_str(&line).unwrap();
            if message["request"]["subtype"] == "initialize" {
                let answer = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": message["request_id"], "response": fake_claude::init_response() } });
                cli_out.write_all(format!("{answer}\n").as_bytes()).await.unwrap();
            }
        }
    });
    let conn = ClaudeConn::start(reader, writer, Arc::new(Recorder::default()));
    let args: Vec<String> = AgentKind::Claude.native_args(Approval::Ask, None, None, None, None).unwrap();
    let preset = preset_session(&args).expect("--session-id");
    conn.expect_session(Some(preset.clone()));
    conn.initialize().await.unwrap();
    let id = tokio::time::timeout(Duration::from_secs(2), conn.new_session(Path::new("/tmp"), json!([]))).await
        .expect("new_session waited for a line Claude never prints");
    assert_eq!(id.unwrap(), preset);
}

#[tokio::test]
async fn claude_conn_runs_a_turn() {
    let (conn, recorder, id) = open(vec![ClaudeStep::Text("Xin "), ClaudeStep::Text("chào"), result("success")]).await;
    let turn = conn.prompt_turn(&id, "chào Claude").await.unwrap();
    let chunks: Vec<_> = recorder.of("agent_message_chunk").iter().map(|u| u["content"]["text"].as_str().unwrap().to_string()).collect();
    assert_eq!(chunks, ["Xin ", "chào"]);
    assert!(recorder.of("agent_message_chunk").iter().all(|u| u["content"]["type"] == "text"));
    let usage = recorder.of("usage_update");
    assert_eq!(usage.len(), 1, "{usage:?}");
    assert_eq!(usage[0]["cost"]["amount"], 0.01);
    assert_eq!(usage[0]["cost"]["currency"], "USD");
    assert_eq!(usage[0]["size"], 1_000_000);
    assert_eq!(turn["stopReason"], "end_turn");
    assert_eq!(turn["usage"]["inputTokens"], 10);
    assert_eq!(turn["usage"]["outputTokens"], 5);
    assert_eq!(turn["usage"]["cachedReadTokens"], 2);
    assert_eq!(turn["usage"]["cachedWriteTokens"], 1);
    conn.close();
}

#[tokio::test]
async fn claude_conn_sends_the_question_as_a_user_line() {
    let recorder = Arc::new(Recorder::default());
    let (reader, writer, log) = fake_claude(vec![result("success")]);
    let conn = ClaudeConn::start(reader, writer, recorder);
    conn.initialize().await.unwrap();
    let id = conn.new_session(Path::new("/tmp"), json!([])).await.unwrap();
    conn.prompt_turn(&id, "làm đi").await.unwrap();
    let sent = log.lock().unwrap().clone();
    assert_eq!(sent[0]["type"], "control_request");
    assert_eq!(sent[0]["request"]["subtype"], "initialize");
    assert!(sent[0]["request_id"].as_str().is_some_and(|r| !r.is_empty()));
    let user = sent.iter().find(|m| m["type"] == "user").unwrap();
    assert_eq!(user["message"]["role"], "user");
    assert_eq!(user["message"]["content"], "làm đi");
    conn.close();
}

#[tokio::test]
async fn claude_conn_initialize_maps_commands_and_models() {
    let recorder = Arc::new(Recorder::default());
    let (reader, writer, _log) = fake_claude(vec![]);
    let conn = ClaudeConn::start(reader, writer, recorder.clone());
    let init = conn.initialize().await.unwrap();
    assert_eq!(init["agentCapabilities"]["loadSession"], true);
    assert_eq!(init["agentCapabilities"]["promptCapabilities"]["image"], true);
    assert_eq!(init["agentCapabilities"]["promptCapabilities"]["embeddedContext"], true);
    let commands = recorder.of("available_commands_update");
    assert_eq!(commands.len(), 1);
    let listed = commands[0]["availableCommands"].as_array().unwrap();
    assert!(listed.iter().any(|c| c["name"] == "review" && c["description"] == "Review a pull request" && c["input"]["hint"] == "[pr]"), "{listed:?}");
    // The suffix stays, so `options::parse_commands` sees a project skill.
    let parsed = crate::agents::options::parse_commands(crate::agents::adapters::AgentKind::Claude, &commands[0], None);
    assert!(parsed.iter().any(|c| c.name == "tg-demo-skill" && c.kind == "skill" && c.source.as_deref() == Some("project")), "{parsed:?}");
    let config = conn.config_options();
    assert_eq!(config[0]["id"], "model");
    assert_eq!(config[0]["type"], "select");
    assert_eq!(config[0]["currentValue"], "default");
    assert_eq!(config[0]["options"][1], json!({ "value": "sonnet", "name": "Sonnet 5.5" }));
    let id = conn.new_session(Path::new("/tmp"), json!([])).await.unwrap();
    assert_eq!(id, fake_claude::SESSION_ID);
    conn.load_session(&id, Path::new("/tmp"), json!([])).await.unwrap();
    assert!(conn.load_session("khac", Path::new("/tmp"), json!([])).await.is_err());
    conn.close();
}

#[tokio::test]
async fn claude_conn_crash_mid_turn_fails_turn() {
    let (conn, recorder, id) = open(vec![ClaudeStep::Text("a"), ClaudeStep::Crash]).await;
    let error = conn.prompt_turn(&id, "x").await.unwrap_err();
    assert!(error.contains("đã dừng"), "{error}");
    assert_eq!(recorder.of("agent_message_chunk").len(), 1);
    // A later turn fails at once instead of waiting forever.
    assert!(conn.prompt_turn(&id, "y").await.is_err());
}

#[tokio::test]
async fn claude_conn_ignores_unknown_messages() {
    let (conn, _recorder, id) = open(vec![
        ClaudeStep::Line(json!({"type":"brand_new","x":1})),
        ClaudeStep::Line(json!({"type":"system","subtype":"weird"})),
        result("success"),
    ]).await;
    assert_eq!(conn.prompt_turn(&id, "x").await.unwrap()["stopReason"], "end_turn");
    conn.close();
}

#[tokio::test]
async fn claude_conn_maps_result_errors() {
    let (conn, _recorder, id) = open(vec![result("error_max_turns")]).await;
    assert_eq!(conn.prompt_turn(&id, "x").await.unwrap()["stopReason"], "max_turn_requests");
    conn.close();
    let (conn, recorder, id) = open(vec![result("error_during_execution")]).await;
    let error = conn.prompt_turn(&id, "x").await.unwrap_err();
    assert!(error.starts_with("Claude báo lỗi: "), "{error}");
    assert_eq!(recorder.of("usage_update").len(), 1, "cost still counts");
    conn.close();
    let refusal = json!({"type":"result","subtype":"success","is_error":false,"stop_reason":"refusal","usage":{}});
    let (conn, _recorder, id) = open(vec![ClaudeStep::Line(refusal)]).await;
    assert_eq!(conn.prompt_turn(&id, "x").await.unwrap()["stopReason"], "refusal");
    conn.close();
}

#[tokio::test]
async fn claude_conn_turns_report_their_own_usage() {
    // Shapes from `tests/fixtures/claude/2.1.318/ask-session.jsonl`: `usage` is per turn,
    // `modelUsage` and `total_cost_usd` add up over the session.
    let second = json!({"input_tokens":4,"cache_creation_input_tokens":93,"cache_read_input_tokens":32758,"output_tokens":43});
    let (conn, _recorder, id) = open(vec![ClaudeStep::Result { stop: "success", usage: second, cost: 0.19 }]).await;
    conn.prompt_turn(&id, "1").await.unwrap();
    let turn = conn.prompt_turn(&id, "2").await.unwrap();
    assert_eq!(turn["usage"], json!({"inputTokens":4,"outputTokens":43,"cachedReadTokens":32758,"cachedWriteTokens":93}));
    conn.close();
}

fn tool_use(name: &str, input: Value) -> ClaudeStep {
    ClaudeStep::Line(json!({
        "type": "assistant",
        "message": { "role": "assistant", "content": [{ "type": "tool_use", "id": "toolu_1", "name": name, "input": input }] },
        "parent_tool_use_id": null,
        "session_id": fake_claude::SESSION_ID,
    }))
}

fn tool_result(content: Value, is_error: bool) -> ClaudeStep {
    ClaudeStep::Line(json!({
        "type": "user",
        "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": "toolu_1", "content": content, "is_error": is_error }] },
        "parent_tool_use_id": null,
        "session_id": fake_claude::SESSION_ID,
    }))
}

#[tokio::test]
async fn claude_conn_maps_todo_and_task_tools_to_plan_updates() {
    let (conn, recorder, id) = open(vec![
        tool_use("TodoWrite", json!({"todos": [
            {"content": "Kiểm kê plugin", "status": "in_progress"},
            {"content": "Dọn phần thừa", "status": "pending"},
        ]})),
        tool_use("TaskCreate", json!({"subject": "Chạy kiểm tra"})),
        tool_use("TaskUpdate", json!({"taskId": "1", "status": "completed"})),
        result("success"),
    ]).await;
    conn.prompt_turn(&id, "dọn đi").await.unwrap();
    let plans = recorder.of("plan");
    assert_eq!(plans.len(), 3, "{plans:?}");
    assert_eq!(plans[0]["entries"], json!([
        {"content": "Kiểm kê plugin", "status": "in_progress"},
        {"content": "Dọn phần thừa", "status": "pending"},
    ]));
    assert_eq!(plans[2]["entries"], json!([
        {"content": "Kiểm kê plugin", "status": "completed"},
        {"content": "Dọn phần thừa", "status": "pending"},
        {"content": "Chạy kiểm tra", "status": "pending"},
    ]));
    conn.close();
}

#[tokio::test]
async fn claude_conn_tool_call_and_result() {
    let (conn, recorder, id) = open(vec![tool_use("Bash", json!({"command":"npm test"})), tool_result(json!("ok"), false), result("success")]).await;
    conn.prompt_turn(&id, "chạy test").await.unwrap();
    let calls = recorder.of("tool_call");
    assert_eq!(calls.len(), 1, "{calls:?}");
    assert_eq!(calls[0]["toolCallId"], "toolu_1");
    assert_eq!(calls[0]["kind"], "execute");
    assert_eq!(calls[0]["title"], "npm test");
    assert_eq!(calls[0]["status"], "in_progress");
    assert_eq!(calls[0]["rawInput"]["command"], "npm test");
    // `policy::tool_info` reads the tool's real name from here, as with the adapter.
    assert_eq!(calls[0]["_meta"]["claudeCode"]["toolName"], "Bash");
    let updates = recorder.of("tool_call_update");
    assert_eq!(updates.len(), 1, "{updates:?}");
    assert_eq!(updates[0]["toolCallId"], "toolu_1");
    assert_eq!(updates[0]["status"], "completed");
    assert_eq!(updates[0]["content"], json!([{ "type": "content", "content": { "type": "text", "text": "ok" } }]));
    conn.close();
}

#[tokio::test]
async fn claude_conn_failed_tool_result_reads_text_blocks() {
    let blocks = json!([{ "type": "text", "text": "lỗi 1" }, { "type": "image", "source": {} }, { "type": "text", "text": "lỗi 2" }]);
    let (conn, recorder, id) = open(vec![tool_use("Read", json!({"file_path":"/a/b.rs"})), tool_result(blocks, true), result("success")]).await;
    conn.prompt_turn(&id, "x").await.unwrap();
    let update = &recorder.of("tool_call_update")[0];
    assert_eq!(update["status"], "failed");
    assert_eq!(update["content"][0]["content"]["text"], "lỗi 1\nlỗi 2");
    conn.close();
}

#[tokio::test]
async fn tool_result_is_truncated() {
    let long: String = (0..1_000_000).map(|i| char::from(b'a' + (i % 26) as u8)).collect();
    let (conn, recorder, id) = open(vec![tool_use("Bash", json!({"command":"cat big"})), tool_result(json!(long.clone()), false), result("success")]).await;
    conn.prompt_turn(&id, "x").await.unwrap();
    let text = recorder.of("tool_call_update")[0]["content"][0]["content"]["text"].as_str().unwrap().to_string();
    assert!(text.chars().count() <= 20_001, "{}", text.chars().count());
    assert!(text.starts_with('…'));
    assert!(long.ends_with(text.trim_start_matches('…')));
    assert_eq!(text.trim_start_matches('…').chars().count(), 20_000);
    conn.close();
}

#[test]
fn tool_call_of_maps_tools_like_the_adapter() {
    let call = |name: &str, input: Value| tool_call_of(&json!({ "type": "tool_use", "id": "t", "name": name, "input": input }));
    let read = call("Read", json!({"file_path":"/r/a.rs"}));
    assert_eq!((read["kind"].as_str(), read["title"].as_str()), (Some("read"), Some("Read /r/a.rs")));
    assert_eq!(read["locations"][0]["path"], "/r/a.rs");
    let edit = call("Edit", json!({"file_path":"/r/a.rs","old_string":"a","new_string":"b"}));
    assert_eq!(edit["kind"], "edit");
    assert_eq!(edit["content"], json!([{ "type": "diff", "path": "/r/a.rs", "oldText": "a", "newText": "b" }]));
    let write = call("Write", json!({"file_path":"/r/n.md","content":"mới"}));
    assert_eq!(write["kind"], "edit");
    assert_eq!(write["title"], "Write /r/n.md");
    assert_eq!(write["content"], json!([{ "type": "diff", "path": "/r/n.md", "oldText": null, "newText": "mới" }]));
    let multi = call("MultiEdit", json!({"file_path":"/r/a.rs","edits":[{"old_string":"a","new_string":"b"},{"old_string":"c","new_string":"d"}]}));
    assert_eq!(multi["kind"], "edit");
    assert_eq!(multi["content"].as_array().unwrap().len(), 2);
    assert_eq!(multi["content"][1]["newText"], "d");
    for (name, kind) in [("Grep", "search"), ("Glob", "search"), ("WebFetch", "fetch"), ("WebSearch", "fetch"), ("PowerShell", "execute"), ("mcp__x__y", "other"), ("Task", "other")] {
        assert_eq!(call(name, json!({}))["kind"], kind, "{name}");
    }
    assert_eq!(call("mcp__x__y", json!({}))["title"], "mcp__x__y");
    assert_eq!(call("Bash", json!({}))["title"], "Terminal");
    assert!(call("Bash", json!({"command":"ls"}))["content"].is_null());
}

#[tokio::test]
async fn claude_conn_new_session_fails_when_claude_exits_first() {
    let recorder = Arc::new(Recorder::default());
    let (io, agent) = tokio::io::duplex(1024);
    drop(agent);
    let (reader, writer) = tokio::io::split(io);
    let conn = ClaudeConn::start(reader, writer, recorder);
    let error = tokio::time::timeout(std::time::Duration::from_secs(2), conn.new_session(Path::new("/tmp"), json!([]))).await.unwrap().unwrap_err();
    assert!(error.contains("đã dừng"), "{error}");
    assert!(conn.initialize().await.is_err());
}

/// `claude -p --resume <id>` for a conversation that is not on this machine prints an error
/// `result` carrying that very id, then exits (CLI 2.1.332, 0 tokens). The id must not
/// pass for an opened session.
#[tokio::test]
async fn claude_conn_reports_a_session_that_cannot_open() {
    use tokio::io::AsyncWriteExt;
    let (io, agent) = tokio::io::duplex(4096);
    let (_agent_in, mut agent_out) = tokio::io::split(agent);
    let line = json!({"type":"result","subtype":"error_during_execution","is_error":true,"num_turns":0,"session_id":"s-old",
        "errors":["No conversation found with session ID: s-old"]});
    agent_out.write_all(format!("{line}\n").as_bytes()).await.unwrap();
    agent_out.shutdown().await.unwrap();
    let (reader, writer) = tokio::io::split(io);
    let conn = ClaudeConn::start(reader, writer, Arc::new(Recorder::default()));
    let loaded = tokio::time::timeout(Duration::from_secs(2), conn.load_session("s-old", Path::new("/tmp"), json!([]))).await.unwrap();
    let error = loaded.unwrap_err();
    assert!(error.contains("No conversation found"), "{error}");
    let error = conn.initialize().await.unwrap_err();
    assert!(error.contains("No conversation found"), "{error}");
}

/// The CLI only sends `hook_callback`, `mcp_message` or `elicitation` requests for hooks
/// and SDK MCP servers registered in `initialize`; this connection answers none of them.
#[tokio::test]
async fn initialize_registers_no_hooks_or_sdk_servers() {
    let (_conn, _id, log) = open_logged(vec![]).await;
    let init = controls(&log, "initialize");
    assert_eq!(init.len(), 1);
    assert_eq!(init[0]["request"], json!({ "subtype": "initialize" }));
}

#[test]
fn a_saved_session_is_found_in_any_project() {
    let config = std::env::temp_dir().join(format!("tg-claude-config-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(config.join("projects").join("-other-folder")).unwrap();
    std::fs::write(config.join("projects").join("-other-folder").join("s-1.jsonl"), "{}\n").unwrap();
    assert!(session_saved_in(&config, "s-1"));
    assert!(!session_saved_in(&config, "s-2"));
    assert!(!session_saved_in(&config, "../-other-folder/s-1"), "mã phiên lạ không được thành đường dẫn");
    assert!(!session_saved_in(&config.join("missing"), "s-1"));
    std::fs::remove_dir_all(config).unwrap();
}

async fn open_logged(steps: Vec<ClaudeStep>) -> (Arc<ClaudeConn>, String, fake_claude::Log) {
    let (reader, writer, log) = fake_claude(steps);
    let conn = ClaudeConn::start(reader, writer, Arc::new(Recorder::default()));
    conn.initialize().await.unwrap();
    let id = conn.new_session(Path::new("/tmp"), json!([])).await.unwrap();
    (conn, id, log)
}

async fn until(what: &str, mut ready: impl FnMut() -> bool) {
    tokio::time::timeout(Duration::from_secs(3), async { while !ready() { tokio::task::yield_now().await; } })
        .await.unwrap_or_else(|_| panic!("quá hạn: {what}"));
}

fn controls(log: &fake_claude::Log, subtype: &str) -> Vec<Value> {
    log.lock().unwrap().iter().filter(|m| m["type"] == "control_request" && m["request"]["subtype"] == subtype).cloned().collect()
}

#[tokio::test]
async fn interrupt_when_idle_is_harmless() {
    let (conn, id, log) = open_logged(vec![ClaudeStep::Text("a"), result("success")]).await;
    conn.cancel(&id).unwrap();
    conn.cancel(&id).unwrap();
    assert!(controls(&log, "interrupt").is_empty(), "không có lượt thì không gửi gì");
    let turn = conn.prompt_turn(&id, "hỏi").await.unwrap();
    assert_eq!(turn["stopReason"], "end_turn");
    conn.close();
}

#[tokio::test]
async fn interrupt_ends_turn_as_cancelled() {
    let (conn, id, log) = open_logged(vec![ClaudeStep::Text("a"), ClaudeStep::WaitForControl("interrupt"), result("success")]).await;
    let turn = { let conn = conn.clone(); let id = id.clone(); tokio::spawn(async move { conn.prompt_turn(&id, "dài lắm").await }) };
    until("lượt đã gửi", || log.lock().unwrap().iter().any(|m| m["type"] == "user")).await;
    conn.cancel(&id).unwrap();
    let turn = tokio::time::timeout(Duration::from_secs(3), turn).await.unwrap().unwrap().unwrap();
    assert_eq!(turn["stopReason"], "cancelled");
    assert_eq!(controls(&log, "interrupt").len(), 1);
    conn.close();
}

#[tokio::test]
async fn a_dropped_prompt_frees_the_turn_slot() {
    let (conn, id, _log) = open_logged(vec![ClaudeStep::Text("a"), ClaudeStep::WaitForControl("never")]).await;
    // The caller gives up (`run_turn` stop timeout): the future is dropped mid-turn.
    assert!(tokio::time::timeout(Duration::from_millis(100), conn.prompt_turn(&id, "treo")).await.is_err());
    assert!(conn.turn.lock().unwrap().is_none());
    assert!(!conn.interrupted.load(Ordering::SeqCst));
    // The next prompt is accepted (it reaches Claude and waits), not refused as busy.
    assert!(tokio::time::timeout(Duration::from_millis(100), conn.prompt_turn(&id, "tiếp")).await.is_err());
    conn.close();
}

/// A new turn starts clean: the flag is reset under the `turn` lock, so only a `cancel`
/// made after the slot is filled can mark it interrupted.
#[tokio::test]
async fn a_new_turn_does_not_inherit_a_stale_interrupt() {
    let (conn, _recorder, id) = open(vec![result("success")]).await;
    conn.interrupted.store(true, Ordering::SeqCst);
    assert_eq!(conn.prompt_turn(&id, "x").await.unwrap()["stopReason"], "end_turn");
    conn.close();
}

impl Recorder {
    fn notes(&self, method: &str) -> Vec<Value> { self.notes.lock().unwrap().iter().filter(|(m, _)| m == method).map(|(_, p)| p.clone()).collect() }
}

fn stream(event: Value) -> ClaudeStep {
    ClaudeStep::Line(json!({ "type": "stream_event", "event": event, "parent_tool_use_id": null, "session_id": fake_claude::SESSION_ID }))
}

#[tokio::test]
async fn claude_conn_reports_live_tokens() {
    let (conn, recorder, id) = open(vec![
        stream(json!({"type":"message_start","message":{"usage":{"input_tokens":100,"cache_creation_input_tokens":7,"cache_read_input_tokens":20}}})),
        stream(json!({"type":"message_delta","usage":{"output_tokens":5}})),
        stream(json!({"type":"message_delta","usage":{"output_tokens":12}})),
        result("success"),
    ]).await;
    conn.prompt_turn(&id, "x").await.unwrap();
    let last = recorder.notes("_tg/progress").pop().unwrap();
    // Input as the usage convention has it (cache writes in, cache reads apart).
    assert_eq!((last["inputTokens"].as_u64(), last["cachedInputTokens"].as_u64(), last["outputTokens"].as_u64()), (Some(107), Some(20), Some(12)));
    conn.close();
}

#[tokio::test]
async fn claude_conn_asks_context_after_turn() {
    let table = json!({"totalTokens":184000,"maxTokens":1000000,"percentage":18.4,"categories":[{"name":"Messages","tokens":99300,"color":"x"}]});
    let recorder = Arc::new(Recorder::default());
    let (reader, writer, log) = fake_claude(vec![ClaudeStep::ContextUsage(table.clone()), result("success")]);
    let conn = ClaudeConn::start(reader, writer, recorder.clone());
    conn.initialize().await.unwrap();
    let id = conn.new_session(Path::new("/tmp"), json!([])).await.unwrap();
    conn.prompt_turn(&id, "x").await.unwrap();
    until("_tg/context", || !recorder.notes("_tg/context").is_empty()).await;
    assert_eq!(recorder.notes("_tg/context")[0], table);
    let asked = controls(&log, "get_context_usage");
    assert_eq!((asked.len(), asked[0]["request"]["detail"].as_str()), (1, Some("summary")));
    conn.close();
}

#[tokio::test]
async fn context_refresh_is_rate_limited() {
    let (conn, _id, log) = open_logged(vec![]).await;
    for _ in 0..3 { conn.clone().refresh_context(); }
    until("get_context_usage", || !controls(&log, "get_context_usage").is_empty()).await;
    tokio::time::sleep(Duration::from_millis(50)).await;
    let asked = controls(&log, "get_context_usage");
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0]["request"]["detail"], "summary");
    conn.close();
}

/// A Tauri command can reach `refresh_context` from a thread with no tokio runtime.
#[test]
fn context_refresh_works_outside_a_runtime() {
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let (conn, _id, log) = runtime.block_on(open_logged(vec![]));
    let caller = conn.clone();
    std::thread::spawn(move || caller.refresh_context()).join().expect("no panic outside a runtime");
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    while controls(&log, "get_context_usage").is_empty() && std::time::Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(controls(&log, "get_context_usage").len(), 1);
    conn.close();
}

#[tokio::test]
async fn set_mode_sends_permission_mode() {
    let (conn, _id, log) = open_logged(vec![]).await;
    for (approval, mode) in [(Approval::Deny, "plan"), (Approval::Auto, "acceptEdits"), (Approval::Ask, ASK_MODE)] {
        conn.set_mode(approval).unwrap();
        let want = mode.to_string();
        until("set_permission_mode", || controls(&log, "set_permission_mode").last().is_some_and(|m| m["request"]["mode"] == want.as_str())).await;
    }
    let sent: Vec<_> = controls(&log, "set_permission_mode").iter().map(|m| m["request"]["mode"].as_str().unwrap().to_string()).collect();
    assert_eq!(sent, ["plan", "acceptEdits", ASK_MODE]);
    conn.close();
}

#[tokio::test]
async fn set_config_option_model_sends_set_model() {
    let (conn, id, log) = open_logged(vec![]).await;
    conn.set_config_option(&id, "model", "sonnet").await.unwrap();
    assert_eq!(controls(&log, "set_model")[0]["request"]["model"], "sonnet");
    assert_eq!(conn.config_options()[0]["currentValue"], "sonnet");
    assert!(conn.set_config_option(&id, "thought_level", "high").await.is_err());
    conn.close();
}
