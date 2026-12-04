//! ACP request routing without a desktop runtime, shared by real and fake agents.
use std::{collections::{HashMap, VecDeque}, path::Path, sync::{Arc, Mutex}};
use std::sync::atomic::{AtomicBool,AtomicU64,Ordering};
use serde_json::{json, Value};
use tokio::sync::oneshot;
use crate::AppError;
use crate::{acp::{client::{ClientHandler, HandlerFuture, method_not_found}, handlers::{Sandbox, Terminals}}, agents::adapters::AgentKind, integrations::policy::{self, Verdict}, tasks::headless::AgentEvent};

pub trait EventSink: Send + Sync + 'static {
    fn emit(&self, ev: AgentEvent);
    /// A run for one of the agent's own subagents, nested in `parent`; saved before its events.
    fn child_run(&self, _id: &str, _parent: &str, _agent: AgentKind, _title: &str) {}
    /// That subagent run ended ("done" or "stopped").
    fn child_finished(&self, _id: &str, _status: &str) {}
}
pub trait RuleMemory: Send + Sync + 'static {
    fn rules(&self) -> Result<Vec<String>, String>;
    fn add(&self, rule: &str) -> Result<(), String>;
}
pub type ContextHook = Arc<dyn Fn() + Send + Sync>;
pub type ModeHook = Arc<dyn Fn(Approval) -> Result<(), String> + Send + Sync>;
struct Pending { reply: oneshot::Sender<Value>, tool: Value, options: Vec<Value> }
#[derive(Default)]
struct Permissions { closed: bool, pending: HashMap<String, Pending> }
#[derive(Default)]
struct EventQueue { emitting: bool, queued: VecDeque<AgentEvent> }
fn ask_refused(what: &str) -> AppError {
    app_err!("task.noteAskRefused", "Chỉ hỏi: đã từ chối {what}", what = what)
}
fn forbidden_refused(command: &str) -> AppError {
    app_err!("task.noteForbiddenRefused", "Đã tự động từ chối lệnh bị cấm: {command}", command = command)
}

pub struct TaskSession {
    run_id: String,
    agent: AgentKind,
    cwd: std::path::PathBuf,
    sink: Arc<dyn EventSink>,
    rules: Arc<dyn RuleMemory>,
    sandbox: Arc<Sandbox>,
    terminals: Terminals,
    permissions: Mutex<Permissions>,
    events: Mutex<EventQueue>,
    events_idle: tokio::sync::Notify,
    operation_gate: Arc<tokio::sync::Mutex<bool>>,
    last_cost: Mutex<Option<f64>>,
    /// Tokens of the finished turns of this run; the adapter reports each turn on its own.
    totals: Mutex<(u64,u64,u64)>,
    /// A reopened session keeps counting cost from where it was; this run owes only the rest.
    cost_base: Mutex<f64>,
    /// While a reopened session replays itself, nothing of it belongs to this run.
    muted: AtomicBool,
    busy: AtomicBool,
    approval: Mutex<Approval>,
    /// A question in a throwaway draft: it may never leave `Deny` (its draft goes away).
    throwaway: AtomicBool,
    /// Tells the connection about a new `approval` (Claude's own permission mode follows it).
    mode_hook: Mutex<Option<ModeHook>>,
    context_hook: Mutex<Option<ContextHook>>,
    /// The agent's latest message, and whether a tool call ended it (the next chunk starts anew).
    reply: Mutex<(String, bool)>,
    /// The agent's own subagents (ACP child sessions): session id → (run id, still working).
    subagents: Mutex<HashMap<String, (String, bool)>>,
    /// Counts turns, so Kiro's credit frames can tell a new turn from the same one.
    turn_seq: AtomicU64,
    /// Kiro credits: finished turns, and the latest frame per Kiro session (turn, credits).
    kiro: Mutex<(f64, HashMap<String, (u64, f64)>)>,
    /// Kiro extension notifications already noted in the log (the first of each kind).
    kiro_seen: Mutex<std::collections::HashSet<String>>,
    /// Characters of the agent's text this turn, for the estimated token counter (chars / 4).
    turn_chars: AtomicU64,
    /// When the last estimated `progress` went out (at most one per 250 ms).
    progress_at: Mutex<Option<std::time::Instant>>,
    /// The connection sent real counts (`_tg/progress`): the estimate stays silent.
    real_progress: AtomicBool,
    /// Claude's own `_tg/context` arrived: the category-less `usage_update` summary would only overwrite it.
    rich_context: AtomicBool,
}

/// How permission requests are answered. `Ask` shows a card; `Auto` allows without asking
/// (forbidden commands stay forbidden); `Deny` refuses everything and every file write,
/// for questions asked of agents without a read-only CLI flag.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Approval { #[default] Ask, Auto, Deny }
fn cancelled() -> Value { json!({"outcome":{"outcome":"cancelled"}}) }
fn selected(option: &str) -> Value { json!({"outcome":{"outcome":"selected","optionId":option}}) }
impl TaskSession {
    pub fn new(run_id:&str, agent:AgentKind, root:&Path, sink:Arc<dyn EventSink>, rules:Arc<dyn RuleMemory>) -> Result<Self,crate::AppError> {
        let sandbox = Arc::new(Sandbox::new(root)?);
        Ok(Self {run_id:run_id.into(),agent,cwd:root.to_path_buf(),sink,rules,terminals:Terminals::new(sandbox.clone()),sandbox,permissions:Mutex::default(),events:Mutex::default(),events_idle:tokio::sync::Notify::new(),operation_gate:Arc::new(tokio::sync::Mutex::new(false)),last_cost:Mutex::new(None),totals:Mutex::default(),cost_base:Mutex::new(0.0),muted:AtomicBool::new(false),busy:AtomicBool::new(false),approval:Mutex::new(Approval::Ask),throwaway:AtomicBool::new(false),mode_hook:Mutex::new(None),context_hook:Mutex::new(None),reply:Mutex::default(),subagents:Mutex::default(),turn_seq:AtomicU64::new(0),kiro:Mutex::default(),kiro_seen:Mutex::default(),turn_chars:AtomicU64::new(0),progress_at:Mutex::new(None),real_progress:AtomicBool::new(false),rich_context:AtomicBool::new(false)})
    }
    fn queue(&self, event:AgentEvent) { self.events.lock().unwrap().queued.push_back(event); }
    /// Changes how requests are answered, and tells the connection through the hook if there is one.
    /// A hook that fails only costs the agent-side mode: the app still answers by the new value.
    pub fn set_approval(&self, approval:Approval) {
        *self.approval.lock().unwrap() = approval;
        let hook = self.mode_hook.lock().unwrap().clone();
        if let Some(Err(e)) = hook.map(|hook| hook(approval)) { self.note(crate::tasks::mode_failed(self.agent, e)); }
    }
    /// The session is a question in a throwaway draft, deleted when it ends.
    pub fn set_throwaway(&self) { self.throwaway.store(true, Ordering::SeqCst); }
    /// The user's switch of mode in an open session. A throwaway question refuses to allow
    /// edits: they would land in a draft that goes away with the session.
    pub fn switch_approval(&self, approval:Approval) -> Result<(),crate::AppError> {
        if approval != Approval::Deny && self.throwaway.load(Ordering::SeqCst) {
            return Err(app_err!("task.throwawayReadonly", "{agent} trả lời Chỉ hỏi trong một bản nháp tạm, sẽ bị xoá khi phiên kết thúc, nên phiên này không sửa code được. Hãy mở phiên mới.", agent = self.agent.display_name()));
        }
        self.set_approval(approval);
        Ok(())
    }
    /// Set by `start_task` (`follow_mode`) once the connection exists.
    pub fn set_mode_hook(&self, hook:ModeHook) { *self.mode_hook.lock().unwrap() = Some(hook); }
    /// Set by `start_task` (`follow_context`): asks the connection for a fresh context table.
    pub fn set_context_hook(&self, hook:ContextHook) { *self.context_hook.lock().unwrap() = Some(hook); }
    pub fn refresh_context(&self) {
        let hook = self.context_hook.lock().unwrap().clone();
        if let Some(hook) = hook { hook(); }
    }
    pub fn approval(&self) -> Approval { *self.approval.lock().unwrap() }
    /// The agent's latest message: a delegated agent's summary for its parent.
    pub fn last_reply(&self) -> String { self.reply.lock().unwrap().0.clone() }
    pub fn agent(&self) -> AgentKind { self.agent }
    /// An approval card for something an agent asked through tg-bridge. True only if allowed.
    pub fn ask(&self, action:String, reason:String) -> crate::integrations::bridge::BoxFuture<bool> {
        let card = self.permission(json!({
            "toolCall": {"title": format!("{action} — lý do: {reason}"), "kind": "other", "rawInput": {"source": "tg-bridge"}},
            "options": [{"optionId":"allow","name":"Cho phép","kind":"allow_once"},{"optionId":"deny","name":"Từ chối","kind":"reject_once"}],
        }));
        Box::pin(async move { matches!(card.await, Ok(v) if v["outcome"]["optionId"] == "allow") })
    }
    /// A line from TG Studio itself in the run's log (shown like stderr); see `note_event`.
    pub fn note(&self, note: impl Into<AppError>) {
        self.queue(crate::tasks::note_event(&self.run_id, self.agent, note.into())); self.flush_events();
    }
    fn queue_data(&self, kind:&'static str, data:Value) {
        let mut event=AgentEvent::new(&self.run_id,self.agent,kind);event.data=Some(data);self.queue(event);
    }
    // Deliver outside state locks. Reentrant sinks enqueue behind the current event.
    fn flush_events(&self) {
        let mut events=self.events.lock().unwrap();
        if events.emitting {return;}
        events.emitting=true;
        loop {
            match events.queued.pop_front() {
                Some(event) => {drop(events);self.sink.emit(event);events=self.events.lock().unwrap();}
                None => {events.emitting=false;self.events_idle.notify_waiters();break;}
            }
        }
    }
    pub fn respond_permission(&self, request_id:&str, option_id:&str, always:bool)->Result<(),crate::AppError> {
        let mut permissions = self.permissions.lock().unwrap();
        let pending = permissions.pending.get(request_id).ok_or_else(|| app_err!("task.permissionEnded", "Yêu cầu duyệt đã kết thúc."))?;
        let option = pending.options.iter().find(|o|o["optionId"] == option_id).ok_or_else(|| app_err!("task.invalidOption", "Lựa chọn không hợp lệ."))?;
        if always && matches!(option["kind"].as_str(), Some("allow_once" | "allow_always")) {
            let tool = policy::tool_info(&pending.tool);
            if tool.kind == "execute" {
                if let Some(rule) = tool.command.as_deref().and_then(policy::rule_for) { self.rules.add(&rule)?; }
            }
        }
        let pending = permissions.pending.remove(request_id).unwrap();
        let outcome = selected(option_id);
        let _ = pending.reply.send(outcome.clone());
        self.queue_data("permission_resolved",json!({"requestId":request_id,"outcome":outcome["outcome"]}));
        drop(permissions);
        self.flush_events();
        Ok(())
    }
    /// The agent withdrew one request (Claude's `control_cancel_request`): only its card closes.
    fn withdraw_permission(&self, request_id:&str) {
        let mut permissions = self.permissions.lock().unwrap();
        let Some(pending) = permissions.pending.remove(request_id) else { return };
        let _ = pending.reply.send(cancelled());
        self.queue_data("permission_resolved",json!({"requestId":request_id,"outcome":{"outcome":"cancelled"}}));
        drop(permissions);
        self.flush_events();
    }
    /// Stops accepting permission requests too, covering requests queued during shutdown.
    pub fn cancel_pending(&self) {
        let mut permissions = self.permissions.lock().unwrap();
        permissions.closed = true;
        for (id,pending) in permissions.pending.drain() {
            let _ = pending.reply.send(cancelled());
            self.queue_data("permission_resolved",json!({"requestId":id,"outcome":{"outcome":"cancelled"}}));
        }
        drop(permissions);
        self.flush_events();
    }
    /// A stopped turn closes the session to cards and updates; the next turn of a session
    /// that is still alive opens it again. Without this, every later permission request was
    /// answered "cancelled" (the agent saw "Tool use aborted") and its replies were dropped.
    pub fn reopen(&self) {
        if let Ok(gate) = self.operation_gate.try_lock() { if *gate { return; } }
        self.permissions.lock().unwrap().closed = false;
    }
    pub fn set_muted(&self, muted:bool) { self.muted.store(muted,Ordering::SeqCst); }
    pub fn set_cost_base(&self, base:f64) { *self.cost_base.lock().unwrap()=base; }
    pub fn is_busy(&self) -> bool { self.busy.load(Ordering::SeqCst) }
    /// The folder the agent works in.
    pub fn root(&self) -> &Path { &self.cwd }
    pub fn set_busy(&self, busy:bool) {
        if busy && !self.busy.swap(true,Ordering::SeqCst) { self.new_turn(); }
        else { self.busy.store(busy,Ordering::SeqCst); }
    }
    /// True for the one caller that may start the next turn.
    pub fn claim_turn(&self) -> bool {
        let claimed = self.busy.compare_exchange(false,true,Ordering::SeqCst,Ordering::SeqCst).is_ok();
        if claimed { self.new_turn(); }
        claimed
    }
    fn new_turn(&self) {
        self.turn_seq.fetch_add(1,Ordering::SeqCst);
        self.turn_chars.store(0,Ordering::SeqCst);
        *self.progress_at.lock().unwrap() = None;
    }
    /// Estimated output tokens of the turn (~4 characters each), unless real counts exist.
    /// `force` skips the 250 ms throttle (the last event of a turn).
    fn estimated_progress(&self, force:bool) {
        if self.real_progress.load(Ordering::SeqCst) { return; }
        let chars = self.turn_chars.load(Ordering::SeqCst);
        if chars == 0 { return; }
        {
            let mut at = self.progress_at.lock().unwrap();
            let now = std::time::Instant::now();
            if !force && at.is_some_and(|t| now.duration_since(t) < std::time::Duration::from_millis(250)) { return; }
            *at = Some(now);
        }
        self.queue_data("progress", json!({"inputTokens": null, "outputTokens": chars.div_ceil(4), "estimated": true}));
    }
    /// The first notification of each Kiro extension goes to the run's log (muted, so not in
    /// the chat): Kiro's own messages are undocumented, and this shows what a version sends.
    fn note_kiro_extension(&self, method:&str, params:&Value) {
        if !method.trim_start_matches('_').starts_with("kiro.dev/") { return; }
        if !self.kiro_seen.lock().unwrap().insert(method.to_string()) { return; }
        let mut body = params.to_string();
        if body.len() > 400 { body.truncate(body.char_indices().take_while(|(i, _)| *i < 400).last().map(|(i, c)| i + c.len_utf8()).unwrap_or(0)); body.push('…'); }
        let mut event = AgentEvent::new(&self.run_id,self.agent,"stderr");
        event.line = Some(format!("◇ kiro {method} {body}"));
        self.queue(event);
        self.flush_events();
    }
    /// Kiro reports credits, not tokens (`_kiro.dev/metadata`), after each model call; a
    /// frame covers its session's turn so far, so a later frame of the same turn replaces it.
    /// Frames of a sub-agent session count too: that work belongs to this run.
    fn kiro_metering(&self, params:&Value) {
        if let Some(percent) = params["contextUsagePercentage"].as_f64().filter(|p| p.is_finite() && *p >= 0.0) {
            self.queue_data("context", json!({"used": null, "size": null, "percent": percent, "source": "kiro"}));
        }
        let Some(credits) = crate::usage::kiro_credits(params) else { return };
        let turn = self.turn_seq.load(Ordering::SeqCst);
        let key = params["sessionId"].as_str().unwrap_or_default().to_string();
        let (total, this_turn) = {
            let mut kiro = self.kiro.lock().unwrap();
            if let Some((seen, earlier)) = kiro.1.get(&key).copied() { if seen != turn { kiro.0 += earlier; } }
            kiro.1.insert(key, (turn, credits));
            let this_turn: f64 = kiro.1.values().filter(|f| f.0 == turn).map(|f| f.1).sum();
            (kiro.0 + kiro.1.values().map(|f| f.1).sum::<f64>(), this_turn)
        };
        let cost = total * crate::usage::KIRO_USD_PER_CREDIT;
        *self.last_cost.lock().unwrap() = Some(cost);
        let usage = self.with_totals(crate::usage::Usage {cost_usd:Some(cost),source:"reported",cumulative:true,..Default::default()});
        let mut event = AgentEvent::new(&self.run_id,self.agent,"usage");
        event.usage = Some(usage);
        // Kiro counts credits; the UI shows them as Kiro does, next to the turn's time.
        event.data = Some(json!({"credits": total, "turnCredits": this_turn}));
        self.queue(event);
    }
    fn with_totals(&self, mut usage:crate::usage::Usage) -> crate::usage::Usage {
        let t=*self.totals.lock().unwrap();
        usage.input_tokens=t.0; usage.cached_input_tokens=t.1; usage.output_tokens=t.2;
        usage
    }
    /// Token counts arrive only with the prompt result, per turn; keep the last reported cost with them.
    pub fn turn_finished(&self, result:&Value) {
        self.estimated_progress(true); self.flush_events();
        let cost = *self.last_cost.lock().unwrap();
        if let Some(usage) = crate::usage::parse_acp_turn(result, cost) {
            {
                let mut t=self.totals.lock().unwrap();
                t.0+=usage.input_tokens; t.1+=usage.cached_input_tokens; t.2+=usage.output_tokens;
            }
            let usage=self.with_totals(usage);
            let mut event = AgentEvent::new(&self.run_id,self.agent,"usage");
            event.usage = Some(usage); self.queue(event); self.flush_events();
        }
    }
    /// A subagent announced or changed state: open its nested run, or end it when idle.
    fn subagent_update(&self, update:&Value) {
        let Some(sid) = update["sessionId"].as_str() else { return };
        let state = update["state"]["state"].as_str().unwrap_or("running");
        let mut subs = self.subagents.lock().unwrap();
        let known = subs.get(sid).cloned();
        let id = match &known {
            Some((id, _)) => id.clone(),
            None => {
                let id = format!("{}~{}", self.run_id, subs.len() + 1);
                let title = update["title"].as_str().or(update["description"].as_str()).unwrap_or("Subagent").to_string();
                subs.insert(sid.to_string(), (id.clone(), true));
                drop(subs);
                self.sink.child_run(&id, &self.run_id, self.agent, &title);
                let mut ev = AgentEvent::new(&id, self.agent, "started");
                ev.line = Some(format!("Subagent · {title}"));
                ev.data = Some(json!({"parent": self.run_id, "subagent": true, "title": title}));
                self.queue(ev);
                subs = self.subagents.lock().unwrap();
                id
            }
        };
        let working = known.map_or(true, |k| k.1);
        match state {
            "idle" if working => {
                subs.insert(sid.to_string(), (id.clone(), false));
                drop(subs);
                self.sink.child_finished(&id, "done");
                let mut ev = AgentEvent::new(&id, self.agent, "exit");
                ev.code = Some(0);
                ev.data = Some(json!({"status": "done"}));
                self.queue(ev);
            }
            "running" if !working => {
                subs.insert(sid.to_string(), (id.clone(), true));
                drop(subs);
                self.queue(AgentEvent::new(&id, self.agent, "user"));
            }
            _ => {}
        }
    }
    fn subagent_event(&self, child:&str, update:&Value) {
        let (kind, data) = match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") if update["content"]["type"] == "text" => match update["content"]["text"].as_str() {
                Some(text) => ("message", json!({"text": text})),
                None => return,
            },
            Some("tool_call" | "tool_call_update") => ("tool", update.clone()),
            Some("plan") => ("plan", update.clone()),
            Some(crate::acp::claude_conn::SUB_USAGE) => {
                let n = |k: &str| update[k].as_u64().unwrap_or(0);
                let mut ev = AgentEvent::new(child, self.agent, "usage");
                // Its cost is already in the parent's: Claude's `total_cost_usd` covers the whole
                // process, subagents included. Zero here, or the UI would estimate it a second time.
                ev.usage = Some(crate::usage::Usage { input_tokens: n("inputTokens"), cached_input_tokens: n("cachedReadTokens"), output_tokens: n("outputTokens"), cost_usd: Some(0.0), source: "reported", cumulative: true });
                self.queue(ev);
                return;
            }
            _ => return,
        };
        let mut ev = AgentEvent::new(child, self.agent, kind);
        ev.data = Some(data);
        self.queue(ev);
    }

    pub async fn finish(&self) {
        // Subagents still working end with their parent's session.
        let open: Vec<String> = self.subagents.lock().unwrap().values_mut().filter(|c| c.1).map(|c| { c.1 = false; c.0.clone() }).collect();
        for id in open {
            self.sink.child_finished(&id, "stopped");
            let mut ev = AgentEvent::new(&id, self.agent, "exit");
            ev.data = Some(json!({"status": "stopped"}));
            self.queue(ev);
        }
        self.flush_events();
        self.cancel_pending();
        let mut closed=self.operation_gate.lock().await;
        *closed=true;
        self.terminals.kill_all().await;
        drop(closed);
        // A sink may be running on another thread. Drain pre-close updates before
        // the lifecycle owner publishes exit, without holding session locks.
        loop {
            let idle=self.events_idle.notified();tokio::pin!(idle);idle.as_mut().enable();
            if !self.events.lock().unwrap().emitting {break;}
            idle.await;
        }
    }
    fn permission(&self, params:Value) -> HandlerFuture {
        let mut permissions = self.permissions.lock().unwrap();
        if permissions.closed { return Box::pin(async {Ok(cancelled())}); }
        let tool = params["toolCall"].clone();
        let options = params["options"].as_array().cloned().unwrap_or_default();
        let info = policy::tool_info(&tool);
        let verdict = policy::evaluate(&info, &self.rules.rules().unwrap_or_default());
        // Auto still asks when the policy cannot read the command (`git $'push'`, `git -c …`).
        let unclear = info.command.as_deref().is_some_and(policy::must_ask);
        let verdict = match (verdict, self.approval()) {
            (Verdict::Ask, Approval::Auto) if !unclear => Verdict::Allow,
            // Claude in plan mode writes its plan to a file (spec §11.2): the one write Chỉ hỏi allows.
            // Only Ask and Allow can become Allow here: a policy Deny is never overridden.
            (Verdict::Ask | Verdict::Allow, Approval::Deny) if self.agent == AgentKind::Claude && is_claude_plan_write(&info, &tool) => Verdict::Allow,
            (_, Approval::Deny) => Verdict::Deny,
            (v, _) => v,
        };
        let automatic = match verdict { Verdict::Allow => Some("allow_once"), Verdict::Deny => Some("reject_once"), Verdict::Ask => None };
        if verdict == Verdict::Deny {
            let what = policy::tool_info(&tool);
            let note = if self.approval() == Approval::Deny {
                ask_refused(&what.command.unwrap_or_else(|| tool["title"].as_str().unwrap_or("thao tác").to_string()))
            } else {
                forbidden_refused(&what.command.unwrap_or_default())
            };
            self.queue(crate::tasks::note_event(&self.run_id, self.agent, note));
        }
        if let Some(kind) = automatic {
            if let Some(id) = options.iter().find(|o|o["kind"] == kind).and_then(|o|o["optionId"].as_str()) {
                let result = selected(id);
                drop(permissions);
                self.flush_events();
                return Box::pin(async move {Ok(result)});
            }
            // Forbidden commands cannot fall back to an approval card.
            if verdict == Verdict::Deny {
                drop(permissions);
                self.flush_events();
                return Box::pin(async {Ok(cancelled())});
            }
        }
        // A connection that can withdraw a request names it (`tgRequestId`), so `withdraw_permission` finds the card.
        let id = params[crate::acp::client::REQUEST_ID_KEY].as_str().map(str::to_string).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        // A request id already waiting keeps its card: a second one under the same id cannot replace it.
        if permissions.pending.contains_key(&id) {
            drop(permissions);
            return Box::pin(async {Ok(cancelled())});
        }
        let (reply, receiver) = oneshot::channel();
        permissions.pending.insert(id.clone(), Pending {reply,tool:tool.clone(),options:options.clone()});
        // Shown on the card, so "Always allow" says exactly what it will allow.
        let info = policy::tool_info(&tool);
        let rule = if info.kind == "execute" { info.command.as_deref().and_then(policy::rule_for) } else { None };
        self.queue_data("permission",json!({"requestId":id,"toolCall":tool,"options":options,"rule":rule}));
        drop(permissions);
        self.flush_events();
        Box::pin(async move {Ok(receiver.await.unwrap_or_else(|_|cancelled()))})
    }
}
/// An edit whose every file lies in `~/.claude/plans`, where Claude in plan mode keeps its plan.
fn is_claude_plan_write(info:&policy::ToolInfo, tool:&Value) -> bool {
    if info.kind != "edit" || info.command.is_some() { return false; }
    let Some(home) = crate::agents::detect::home_dir().filter(|h| !h.is_empty()) else { return false };
    let plans = Path::new(&home).join(".claude").join("plans");
    let raw = &tool["rawInput"];
    let named = ["file_path", "path", "notebook_path"].iter().map(|k| &raw[*k]);
    let in_content = tool["content"].as_array().into_iter().flatten().map(|c| &c["path"]);
    let in_locations = tool["locations"].as_array().into_iter().flatten().map(|l| &l["path"]);
    let paths: Vec<&Value> = named.chain(in_content).chain(in_locations).filter(|p| !p.is_null()).collect();
    !paths.is_empty() && paths.iter().all(|p| p.as_str().is_some_and(|p| inside_dir(Path::new(p), &plans)))
}

/// True when `path` names something strictly inside `dir`, as the file system resolves it:
/// absolute, no `..`, and symlinks followed. A part that does not exist yet (a new plan, a
/// plans folder Claude has still to create) is taken as written under its resolved parent;
/// a dangling symlink is refused, since writing through it would create its target.
fn inside_dir(path:&Path, dir:&Path) -> bool {
    use std::path::Component;
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) { return false; }
    match (resolve(path), resolve(dir)) {
        (Some(path), Some(dir)) => path != dir && path.starts_with(&dir),
        _ => false,
    }
}

/// `path` with its existing part canonicalized and the rest appended unchanged.
fn resolve(path:&Path) -> Option<std::path::PathBuf> {
    if std::fs::symlink_metadata(path).is_ok() { return std::fs::canonicalize(path).ok(); }
    let (parent, name) = (path.parent()?, path.file_name()?);
    Some(resolve(parent)?.join(name))
}

impl ClientHandler for TaskSession {
    fn on_notification(&self, method:&str, params:Value) {
        if method == crate::acp::client::WITHDRAW_PERMISSION {
            if let Some(id) = params["requestId"].as_str() { self.withdraw_permission(id); }
            return;
        }
        if method == crate::acp::client::NO_ASKING_MODE {
            self.note(app_err!("task.noteNoAskMode", "{agent} không có chế độ xin duyệt: nếu thiết lập riêng của CLI đang tự duyệt, agent có thể chạy công cụ của nó mà không hiện thẻ duyệt. TG Studio vẫn chặn lệnh bị cấm và chế độ Chỉ hỏi ở terminal và tệp do app cấp.", agent = self.agent.display_name()));
            return;
        }
        if self.muted.load(Ordering::SeqCst) { return; }
        self.note_kiro_extension(method, &params);
        if method.trim_start_matches('_') == "kiro.dev/metadata" { self.kiro_metering(&params); self.flush_events(); return; }
        if method == "_tg/progress" || method == "tg/progress" {
            self.real_progress.store(true,Ordering::SeqCst);
            let mut data = json!({"inputTokens": params["inputTokens"], "outputTokens": params["outputTokens"], "estimated": false});
            if params["cachedInputTokens"].is_u64() { data["cachedInputTokens"] = params["cachedInputTokens"].clone(); }
            self.queue_data("progress", data);
            self.flush_events();
            return;
        }
        if method == "_tg/context" {
            self.rich_context.store(true,Ordering::SeqCst);
            self.queue_data("context", claude_context(&params)); self.flush_events();
            return;
        }
        if method != "session/update" {
            if let Some(update) = crate::agents::options::commands_in(method, &params) {
                self.queue_data("commands", json!({"commands": crate::agents::options::parse_commands(self.agent, &update, Some(&self.cwd))}));
                self.flush_events();
            }
            return;
        }
        let permissions=self.permissions.lock().unwrap();
        if permissions.closed {return;}
        let update = &params["update"];
        if update["sessionUpdate"] == "subagent_update" { drop(permissions); self.subagent_update(update); self.flush_events(); return; }
        // A subagent's own messages and tool calls go to its nested run.
        let child = params["sessionId"].as_str().and_then(|s| self.subagents.lock().unwrap().get(s).map(|c| c.0.clone()));
        if let Some(child) = child { drop(permissions); self.subagent_event(&child, update); self.flush_events(); return; }
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") => {
                if update["content"]["type"] == "text" {
                    if let Some(text) = update["content"]["text"].as_str() {
                        let mut reply=self.reply.lock().unwrap();
                        if reply.1 { reply.0.clear(); reply.1=false; }
                        reply.0.push_str(text);
                        drop(reply);
                        self.turn_chars.fetch_add(text.chars().count() as u64,Ordering::SeqCst);
                        self.queue_data("message",json!({"text":text}));
                        self.estimated_progress(false);
                    }
                }
            }
            Some("tool_call" | "tool_call_update") => { self.reply.lock().unwrap().1=true; self.queue_data("tool",update.clone()) }
            Some("available_commands_update") => self.queue_data("commands", json!({"commands": crate::agents::options::parse_commands(self.agent, update, Some(&self.cwd))})),
            Some("plan") => self.queue_data("plan",update.clone()),
            Some("usage_update") => {
                if !self.rich_context.load(Ordering::SeqCst) {
                    if let Some(context) = crate::usage::parse_context(update) { self.queue_data("context", context); }
                }
                if let Some(windows) = crate::usage::parse_rate_limit(&update["_meta"]["_claude/rateLimit"]) {
                    self.queue_data("limits", json!({"windows": windows}));
                }
                if let Some(mut usage) = crate::usage::parse_acp(update) {
                    let base={
                        let mut base=self.cost_base.lock().unwrap();
                        // Below what the old session had spent: this process counts from zero (the CLI did
                        // not carry the old total over), so nothing is subtracted for the rest of it.
                        if usage.cost_usd.is_some_and(|c| c < *base) { *base=0.0; }
                        *base
                    };
                    usage.cost_usd=usage.cost_usd.map(|c|(c-base).max(0.0));
                    *self.last_cost.lock().unwrap() = usage.cost_usd;
                    let usage=self.with_totals(usage);
                    let mut event = AgentEvent::new(&self.run_id,self.agent,"usage");
                    event.usage = Some(usage); self.queue(event);
                }
            }
            _ => {}
        }
        drop(permissions);
        self.flush_events();
    }
    fn on_request(&self, method:String, params:Value)->HandlerFuture {
        if method == "session/request_permission" {return self.permission(params);}
        let sandbox = self.sandbox.clone(); let terminals = self.terminals.clone();
        let operation_gate = self.operation_gate.clone();
        if self.approval() == Approval::Deny && method == "fs/write_text_file" {
            return Box::pin(async {Err(crate::acp::transport::RpcError {code:-32000,message:"Chế độ Chỉ hỏi: không được ghi tệp.".into(),data:None})});
        }
        // An adapter may run a command without asking first (its own CLI set to approve):
        // Chỉ hỏi and the forbidden list hold here too, not only on permission requests.
        if method == "terminal/create" {
            let command = policy::terminal_command(&params);
            let refusal = if self.approval() == Approval::Deny {
                Some((ask_refused(&command), "Chế độ Chỉ hỏi: không được chạy lệnh."))
            } else if policy::is_forbidden(&command) {
                Some((forbidden_refused(&command), "Lệnh này bị TG Studio cấm."))
            } else { None };
            if let Some((line, message)) = refusal {
                self.note(line);
                return Box::pin(async move {Err(crate::acp::transport::RpcError {code:-32000,message:message.into(),data:None})});
            }
        }
        Box::pin(async move {
            match method.as_str() {
                "fs/read_text_file" | "fs/write_text_file" | "terminal/create" => {
                    let closed=operation_gate.lock().await;
                    if *closed {return Err(crate::acp::transport::RpcError {code:-32000,message:"Phiên đã kết thúc.".into(),data:None});}
                    match method.as_str() {
                        "fs/read_text_file" => sandbox.read_text_file(&params),
                        "fs/write_text_file" => sandbox.write_text_file(&params),
                        _ => terminals.create(&params).await,
                    }
                },
                "terminal/output" => terminals.output(&params).await,
                "terminal/wait_for_exit" => terminals.wait_for_exit(&params).await,
                "terminal/kill" => terminals.kill(&params).await,
                "terminal/release" => terminals.release(&params).await,
                _ => Err(method_not_found(&method)),
            }
        })
    }
    fn on_closed(&self) { self.cancel_pending(); }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn available_commands_update_emits_commands_using_session_directory() {
        let root = std::env::temp_dir().join(format!("tg-session-commands-{}", uuid::Uuid::new_v4()));
        let skill = root.join(".agents/skills/tg-codex-skill");
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(skill.join("SKILL.md"), "test").unwrap();
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("run", AgentKind::Codex, &root, sink.clone(), Arc::new(Memory::default())).unwrap();
        let fixture: Value = serde_json::from_str(include_str!("../../tests/fixtures/codex-acp/2.5.0/available-commands.json")).unwrap();
        session.on_notification("session/update", fixture["params"].clone());
        session.on_notification("session/update", json!({"update":{"sessionUpdate":"available_commands_update", "availableCommands":[]}}));
        let events = sink.0.lock().unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].kind, "commands");
        let commands = &events[0].data.as_ref().unwrap()["commands"];
        assert_eq!(commands[4]["source"], "project");
        assert_eq!(commands[4]["insert"], "$tg-codex-skill ");
        assert_eq!(events[1].data.as_ref().unwrap()["commands"], json!([]));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn usage_update_with_claude_rate_limit_emits_limits() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("run", AgentKind::Claude, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.on_notification("session/update", json!({"update":{"sessionUpdate":"usage_update","used":1,"size":2,
            "_meta":{"_claude/rateLimit":{"status":"allowed","unifiedWindows":{"five_hour":{"utilization":0.3,"resetsAt":5,"status":"allowed"}}}}}}));
        session.on_notification("session/update", json!({"update":{"sessionUpdate":"usage_update","used":1,"size":2}}));
        let events: Vec<_> = sink.0.lock().unwrap().iter().cloned().collect();
        assert_eq!(events.len(), 3, "context, limits, context: {:?}", events.iter().map(|e| e.kind).collect::<Vec<_>>());
        assert_eq!(events[0].kind, "context");
        assert_eq!(events[1].kind, "limits");
        let events = vec![events[1].clone()];
        assert_eq!(events[0].data.as_ref().unwrap()["windows"][0]["utilization"], 0.3);
        assert_eq!(events[0].data.as_ref().unwrap()["windows"][0]["resetsAt"], 5000);
    }

    #[test]
    fn rich_claude_context_is_not_overwritten_by_usage_update() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("run", AgentKind::Claude, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.on_notification("_tg/context", json!({"totalTokens":10,"maxTokens":100,"percentage":10.0,"categories":[]}));
        session.on_notification("session/update", json!({"update":{"sessionUpdate":"usage_update","used":5,"size":100,
            "_meta":{"_claude/rateLimit":{"status":"allowed","unifiedWindows":{"five_hour":{"utilization":0.3,"resetsAt":5,"status":"allowed"}}}}}}));
        assert_eq!(events_of(&sink, "context").len(), 1);
        assert_eq!(events_of(&sink, "limits").len(), 1);
    }

    #[test]
    fn kiro_credit_frames_replace_within_a_turn_and_add_up_across_turns() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("run", AgentKind::Kiro, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        let frame = |sid: &str, credits: &[f64]| json!({"sessionId": sid, "meteringUsage": credits.iter().map(|v| json!({"unit":"credit","unitPlural":"credits","value":v})).collect::<Vec<_>>()});
        let cost = |sink: &Recorder| sink.0.lock().unwrap().iter().rev().find_map(|e| e.usage.as_ref().and_then(|u| u.cost_usd)).unwrap();
        // Session creation: context share only, no usage yet (only the log note).
        session.on_notification("_kiro.dev/metadata", json!({"sessionId":"main","contextUsagePercentage":0.7}));
        assert!(sink.0.lock().unwrap().iter().all(|e| matches!(e.kind, "stderr" | "context")));
        assert!(session.claim_turn());
        session.on_notification("_kiro.dev/metadata", frame("main", &[0.5]));
        session.on_notification("_kiro.dev/metadata", frame("main", &[0.5, 0.25]));
        assert!((cost(&sink) - 0.75 * crate::usage::KIRO_USD_PER_CREDIT).abs() < 1e-9);
        session.set_busy(false);
        // The turn's last frame may come after the turn ended: still the same turn.
        session.on_notification("_kiro.dev/metadata", frame("main", &[0.5, 0.5]));
        assert!((cost(&sink) - 1.0 * crate::usage::KIRO_USD_PER_CREDIT).abs() < 1e-9);
        session.set_busy(true);
        session.on_notification("_kiro.dev/metadata", frame("main", &[0.25]));
        session.on_notification("_kiro.dev/metadata", frame("sub", &[0.25]));
        assert!((cost(&sink) - 1.5 * crate::usage::KIRO_USD_PER_CREDIT).abs() < 1e-9);
        let events: Vec<_> = sink.0.lock().unwrap().iter().filter(|e| !matches!(e.kind, "stderr" | "context")).cloned().collect();
        // The first metadata frame is also noted once in the log.
        assert_eq!(sink.0.lock().unwrap().iter().filter(|e| e.kind == "stderr").count(), 1);
        assert!(events.iter().all(|e| e.kind == "usage" && e.usage.as_ref().unwrap().cumulative));
        let last = events.last().unwrap().data.as_ref().unwrap();
        assert!((last["credits"].as_f64().unwrap() - 1.5).abs() < 1e-9);
        assert!((last["turnCredits"].as_f64().unwrap() - 0.5).abs() < 1e-9);
    }

    #[test]
    fn kiro_commands_notification_lists_its_commands() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("run", AgentKind::Kiro, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.on_notification("_kiro.dev/commands/available", json!({"commands":[{"name":"/context","description":"Show context","meta":{"hint":"show"}},{"name":"p","description":"x","meta":{"type":"prompt"}}],"tools":[]}));
        let events: Vec<_> = sink.0.lock().unwrap().iter().filter(|e| e.kind != "stderr").cloned().collect();
        assert_eq!(events[0].kind, "commands");
        let commands = events[0].data.as_ref().unwrap()["commands"].as_array().unwrap().clone();
        assert_eq!(commands[0]["name"], "context");
        assert_eq!(commands[0]["insert"], "/context ");
        assert!(commands.iter().all(|c| c["name"] != "p"));
    }

    #[tokio::test]
    async fn bridge_approval_uses_a_card_and_only_allow_is_true() {
        for (option, expected) in [("allow", true), ("deny", false)] {
            let sink = Arc::new(Recorder::default());
            let session = TaskSession::new("run", AgentKind::Codex, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
            let answer = session.ask("xóa build/".into(), "dọn".into());
            let id = sink.0.lock().unwrap()[0].data.as_ref().unwrap()["requestId"].as_str().unwrap().to_string();
            assert!(sink.0.lock().unwrap()[0].data.as_ref().unwrap()["toolCall"]["title"].as_str().unwrap().contains("xóa build/"));
            session.respond_permission(&id, option, false).unwrap();
            assert_eq!(answer.await, expected);
        }
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("run", AgentKind::Codex, &std::env::temp_dir(), sink, Arc::new(Memory::default())).unwrap();
        let answer = session.ask("a".into(), "b".into());
        session.cancel_pending();
        assert!(!answer.await);
    }

    #[tokio::test]
    async fn a_new_turn_after_a_stop_shows_cards_and_replies_again() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("run", AgentKind::Claude, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.cancel_pending(); // the user pressed Dừng mid-turn
        assert_eq!(session.on_request("session/request_permission".into(), permission("npm test")).await.unwrap(), cancelled());
        session.reopen(); // the next message starts a new turn in the same session
        let response = session.on_request("session/request_permission".into(), permission("npm test"));
        let id = sink.0.lock().unwrap().iter().find(|e| e.kind == "permission").expect("a card").data.as_ref().unwrap()["requestId"].as_str().unwrap().to_string();
        session.respond_permission(&id, "yes", false).unwrap();
        assert_eq!(response.await.unwrap(), selected("yes"));
        session.on_notification("session/update", json!({"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"đã sửa"}}}));
        assert!(sink.0.lock().unwrap().iter().any(|e| e.kind == "message"));
    }

    #[tokio::test]
    async fn a_finished_session_stays_closed() {
        let session = TaskSession::new("run", AgentKind::Claude, &std::env::temp_dir(), Arc::new(Recorder::default()), Arc::new(Memory::default())).unwrap();
        session.finish().await;
        session.reopen();
        assert_eq!(session.on_request("session/request_permission".into(), permission("npm test")).await.unwrap(), cancelled());
    }

    #[tokio::test]
    async fn request_permission_waits_then_cancels() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("run", AgentKind::Claude, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        let response = session.on_request("session/request_permission".into(), permission("npm test"));
        assert_eq!(sink.0.lock().unwrap()[0].kind, "permission");
        session.cancel_pending();
        assert_eq!(response.await.unwrap(), json!({"outcome":{"outcome":"cancelled"}}));
        assert_eq!(sink.0.lock().unwrap()[1].kind, "permission_resolved");
    }
    #[derive(Default)]
    struct Recorder(Mutex<Vec<AgentEvent>>);
    impl EventSink for Recorder { fn emit(&self, ev: AgentEvent) { self.0.lock().unwrap().push(ev); } }
    fn events_of(sink: &Recorder, kind: &str) -> Vec<AgentEvent> {
        sink.0.lock().unwrap().iter().filter(|e| e.kind == kind).cloned().collect()
    }
    fn chunk(session: &TaskSession, text: &str) {
        session.on_notification("session/update", json!({"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":text}}}));
    }
    #[test]
    fn usage_update_emits_context() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Codex, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.on_notification("session/update", json!({"update":{"sessionUpdate":"usage_update","used":999,"size":2000}}));
        let ctx = events_of(&sink, "context");
        assert_eq!(ctx.len(), 1);
        assert_eq!(ctx[0].data.as_ref().unwrap()["percent"], 50.0);
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Kiro, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.on_notification("_kiro.dev/metadata", json!({"sessionId":"main","contextUsagePercentage":7.11}));
        let ctx = events_of(&sink, "context");
        assert_eq!(ctx.len(), 1);
        let d = ctx[0].data.as_ref().unwrap();
        assert_eq!((d["percent"].as_f64(), d["source"].as_str()), (Some(7.11), Some("kiro")));
        assert!(d["used"].is_null() && d["size"].is_null());
    }
    #[test]
    fn estimated_progress_is_throttled() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Codex, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        assert!(session.claim_turn());
        for _ in 0..200 { chunk(&session, "abcd"); }
        assert!(events_of(&sink, "progress").len() <= 2);
        session.turn_finished(&json!({"stopReason":"end_turn"}));
        let last = events_of(&sink, "progress").pop().unwrap();
        assert_eq!(last.data.unwrap(), json!({"inputTokens":null,"outputTokens":200,"estimated":true}));
        // A new turn starts again from zero.
        session.set_busy(false);
        assert!(session.claim_turn());
        chunk(&session, "abcde");
        session.turn_finished(&json!({}));
        assert_eq!(events_of(&sink, "progress").pop().unwrap().data.unwrap()["outputTokens"], 2);
    }
    #[test]
    fn real_progress_silences_the_estimate() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Claude, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.on_notification("_tg/progress", json!({"outputTokens": 10}));
        chunk(&session, "abcd");
        session.turn_finished(&json!({}));
        let progress = events_of(&sink, "progress");
        assert_eq!(progress.len(), 1, "only the real count, no estimate");
        assert_eq!(progress[0].data.as_ref().unwrap()["estimated"], false);
    }
    #[derive(Default)]
    struct Memory(Mutex<Vec<String>>);
    impl RuleMemory for Memory {
        fn rules(&self)->Result<Vec<String>,String> {Ok(self.0.lock().unwrap().clone())}
        fn add(&self, rule:&str)->Result<(),String> {self.0.lock().unwrap().push(rule.into());Ok(())}
    }
    /// A second request under an id that already has a card is refused; the card stays.
    #[tokio::test]
    async fn a_permission_request_cannot_replace_an_existing_card() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Claude, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        let with_id = |command: &str| { let mut p = permission(command); p[crate::acp::client::REQUEST_ID_KEY] = json!("same"); p };
        let first = session.on_request("session/request_permission".into(), with_id("npm test"));
        let second = session.on_request("session/request_permission".into(), with_id("npm run build"));
        assert_eq!(second.await.unwrap(), json!({"outcome":{"outcome":"cancelled"}}));
        let cards = sink.0.lock().unwrap().iter().filter(|e| e.kind == "permission").count();
        assert_eq!(cards, 1);
        session.respond_permission("same", "yes", false).unwrap();
        assert_eq!(first.await.unwrap()["outcome"]["optionId"], "yes");
    }
    #[tokio::test]
    async fn subagent_sessions_go_to_their_own_nested_run() {
        #[derive(Default)]
        struct Sink { events: Mutex<Vec<AgentEvent>>, children: Mutex<Vec<String>> }
        impl EventSink for Sink {
            fn emit(&self, ev: AgentEvent) { self.events.lock().unwrap().push(ev); }
            fn child_run(&self, id: &str, parent: &str, _: AgentKind, title: &str) { self.children.lock().unwrap().push(format!("open {id} {parent} {title}")); }
            fn child_finished(&self, id: &str, status: &str) { self.children.lock().unwrap().push(format!("end {id} {status}")); }
        }
        let root = std::env::temp_dir();
        let sink = Arc::new(Sink::default());
        let session = TaskSession::new("p", AgentKind::Claude, &root, sink.clone(), Arc::new(Memory::default())).unwrap();
        let text = |sid: &str, t: &str| json!({"sessionId": sid, "update": {"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":t}}});
        session.on_notification("session/update", text("root", "Tôi giao cho subagent."));
        session.on_notification("session/update", json!({"sessionId":"root","update":{"sessionUpdate":"subagent_update","sessionId":"kid","title":"Tìm cấu hình","state":{"state":"running"}}}));
        session.on_notification("session/update", json!({"sessionId":"kid","update":{"sessionUpdate":"tool_call","toolCallId":"t","title":"Đọc a.json","status":"completed"}}));
        session.on_notification("session/update", text("kid", "Thấy ở a.json"));
        session.on_notification("session/update", json!({"sessionId":"root","update":{"sessionUpdate":"subagent_update","sessionId":"kid","state":{"state":"idle"}}}));
        session.on_notification("session/update", json!({"sessionId":"root","update":{"sessionUpdate":"tool_call","toolCallId":"u","title":"Sửa a.json","status":"pending"}}));
        session.on_notification("session/update", text("root", "Xong."));
        let events = sink.events.lock().unwrap();
        let of = |run: &str| events.iter().filter(|e| e.run_id == run && e.kind != "progress").map(|e| e.kind).collect::<Vec<_>>();
        assert_eq!(of("p"), ["message", "tool", "message"], "the parent's log has only its own updates");
        assert_eq!(of("p~1"), ["started", "tool", "message", "exit"]);
        let started = events.iter().find(|e| e.run_id == "p~1" && e.kind == "started").unwrap();
        assert_eq!(started.data.as_ref().unwrap()["parent"], "p");
        assert_eq!(*sink.children.lock().unwrap(), ["open p~1 p Tìm cấu hình", "end p~1 done"]);
        // The latest message after the last tool call is what a delegated agent reports back.
        assert_eq!(session.last_reply(), "Xong.");
        drop(events);
        // A subagent still working when the session ends is stopped with it.
        session.on_notification("session/update", json!({"sessionId":"root","update":{"sessionUpdate":"subagent_update","sessionId":"kid2","title":"Khác","state":{"state":"running"}}}));
        session.finish().await;
        assert_eq!(sink.children.lock().unwrap().last().unwrap(), "end p~2 stopped");
    }

    /// Chỉ hỏi lets Claude write its plan (spec §11.2) and nothing else.
    #[test]
    fn set_approval_calls_mode_hook() {
        let session = TaskSession::new("r", AgentKind::Claude, &std::env::temp_dir(), Arc::new(Recorder::default()), Arc::new(Memory::default())).unwrap();
        session.set_approval(Approval::Auto); // no hook yet: only the value changes
        assert_eq!(session.approval(), Approval::Auto);
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        session.set_mode_hook(Arc::new(move |a| { log.lock().unwrap().push(a); Ok(()) }));
        session.set_approval(Approval::Deny);
        assert_eq!(*seen.lock().unwrap(), vec![Approval::Deny]);
        assert_eq!(session.approval(), Approval::Deny);
        // A refusing hook does not undo the app's side: the session still answers by the new value.
        session.set_mode_hook(Arc::new(|_| Err("không đổi được".into())));
        session.set_approval(Approval::Ask);
        assert_eq!(session.approval(), Approval::Ask);
    }
    /// A question in a throwaway draft (Gemini, Kiro, Claude with `TG_CLAUDE_ACP=1`) cannot
    /// become Sửa code: its edits would go away with the draft when the session ends.
    #[test]
    fn a_throwaway_question_keeps_refusing_edits() {
        let session = TaskSession::new("r", AgentKind::Gemini, &std::env::temp_dir(), Arc::new(Recorder::default()), Arc::new(Memory::default())).unwrap();
        session.set_approval(Approval::Deny);
        session.set_throwaway();
        for to in [Approval::Ask, Approval::Auto] {
            let error = session.switch_approval(to).unwrap_err();
            assert_eq!(error.code, "task.throwawayReadonly");
            assert!(error.message.contains("bản nháp tạm"), "{error}");
        }
        assert_eq!(session.approval(), Approval::Deny);
        assert!(session.switch_approval(Approval::Deny).is_ok());
        // A question in place switches freely.
        let in_place = TaskSession::new("r", AgentKind::Claude, &std::env::temp_dir(), Arc::new(Recorder::default()), Arc::new(Memory::default())).unwrap();
        in_place.set_approval(Approval::Deny);
        assert!(in_place.switch_approval(Approval::Ask).is_ok());
        assert_eq!(in_place.approval(), Approval::Ask);
    }
    #[tokio::test]
    async fn deny_allows_only_claude_plan_files() {
        let home = std::path::PathBuf::from(crate::agents::detect::home_dir().unwrap());
        let write = |path: &std::path::Path| json!({
            "toolCall": crate::acp::claude_conn::tool_call_of(&json!({"type":"tool_use","id":"t","name":"Write","input":{"file_path":path,"content":"# kế hoạch"}})),
            "options": [{"optionId":"allow","kind":"allow_once"},{"optionId":"reject","kind":"reject_once"}],
        });
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Claude, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.set_approval(Approval::Deny);
        let plans = home.join(".claude").join("plans");
        assert_eq!(session.on_request("session/request_permission".into(), write(&plans.join("x.md"))).await.unwrap(), selected("allow"));
        for outside in [plans.join("..").join("settings.json"), std::path::PathBuf::from("/tmp/x"), plans.clone(), std::path::PathBuf::from("x.md")] {
            assert_eq!(session.on_request("session/request_permission".into(), write(&outside)).await.unwrap(), selected("reject"), "{outside:?}");
        }
        // Another agent gets no exception, and neither does a command.
        let codex = TaskSession::new("r", AgentKind::Codex, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        codex.set_approval(Approval::Deny);
        assert_eq!(codex.on_request("session/request_permission".into(), write(&plans.join("x.md"))).await.unwrap(), selected("reject"));
        let mut bash = write(&plans.join("x.md"));
        bash["toolCall"] = crate::acp::claude_conn::tool_call_of(&json!({"type":"tool_use","id":"t","name":"Bash","input":{"command":format!("echo > {}", plans.join("x.md").display())}}));
        assert_eq!(session.on_request("session/request_permission".into(), bash).await.unwrap(), selected("reject"));
        assert!(!sink.0.lock().unwrap().iter().any(|e| e.kind == "permission"));
    }

    /// A symlink inside the plans folder cannot carry a write out of it.
    #[cfg(unix)]
    #[test]
    fn plan_folder_check_resolves_symlinks() {
        let base = std::env::temp_dir().join(format!("tg-plans-{}", uuid::Uuid::new_v4()));
        let plans = base.join(".claude/plans");
        let outside = base.join("outside");
        std::fs::create_dir_all(&plans).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, plans.join("link")).unwrap();
        std::os::unix::fs::symlink(outside.join("missing.md"), plans.join("dangling.md")).unwrap();
        std::os::unix::fs::symlink(base.join(".claude/settings.json"), plans.join("file-link.md")).unwrap();
        std::fs::write(base.join(".claude/settings.json"), "{}").unwrap();
        assert!(inside_dir(&plans.join("x.md"), &plans));
        assert!(inside_dir(&plans.join("sub/new/x.md"), &plans), "Claude may create folders under plans");
        for escape in [plans.join("link/x.md"), plans.join("dangling.md"), plans.join("file-link.md"), plans.join("sub/../../settings.json"), plans.clone()] {
            assert!(!inside_dir(&escape, &plans), "{escape:?}");
        }
        // A plans folder that does not exist yet still works, and still holds.
        let fresh = base.join("fresh/.claude/plans");
        assert!(inside_dir(&fresh.join("x.md"), &fresh));
        assert!(!inside_dir(&base.join("fresh/.claude/x.md"), &fresh));
        std::fs::remove_dir_all(base).unwrap();
    }

    #[tokio::test]
    async fn auto_allows_without_a_card_and_deny_refuses_writes() {
        let root = std::env::temp_dir().join(format!("tg-approval-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Kiro, &root, sink.clone(), Arc::new(Memory::default())).unwrap();
        session.set_approval(Approval::Auto);
        assert_eq!(session.on_request("session/request_permission".into(), permission("npm test")).await.unwrap(), selected("yes"));
        assert!(!sink.0.lock().unwrap().iter().any(|e| e.kind == "permission"), "Tự động không hiện thẻ duyệt");
        // Forbidden commands stay forbidden even in Tự động.
        assert_ne!(session.on_request("session/request_permission".into(), permission("git push origin main")).await.unwrap(), selected("yes"));
        session.set_approval(Approval::Deny);
        assert_eq!(session.on_request("session/request_permission".into(), permission("npm test")).await.unwrap(), selected("no"));
        let path = root.join("a.txt");
        assert!(session.on_request("fs/write_text_file".into(), json!({"path": path, "content": "x"})).await.is_err());
        assert!(!path.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    /// An adapter may call `terminal/create` without asking first (its CLI set to approve
    /// by itself): Chỉ hỏi and the forbidden list still hold there.
    #[cfg(unix)]
    #[tokio::test]
    async fn terminal_create_obeys_deny_and_the_forbidden_list() {
        let root = std::env::temp_dir().join(format!("tg-terminal-policy-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Gemini, &root, sink.clone(), Arc::new(Memory::default())).unwrap();
        let marker = root.join("ran");
        let touch = json!({"command":"/usr/bin/touch","args":[marker.to_str().unwrap()]});
        session.set_approval(Approval::Deny);
        assert!(session.on_request("terminal/create".into(), touch.clone()).await.is_err());
        session.set_approval(Approval::Auto);
        for forbidden in [json!({"command":"git","args":["push","origin","main"]}), json!({"command":"/bin/sh","args":["-c","git push"]})] {
            assert!(session.on_request("terminal/create".into(), forbidden).await.is_err());
        }
        assert!(sink.0.lock().unwrap().iter().any(|e| e.kind == "stderr" && e.line.as_deref().unwrap_or("").contains("git push")));
        assert!(!marker.exists());
        let terminal = session.on_request("terminal/create".into(), touch).await.unwrap();
        session.on_request("terminal/wait_for_exit".into(), terminal).await.unwrap();
        assert!(marker.exists(), "lệnh thường vẫn chạy");
        session.finish().await;
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_session_without_an_asking_mode_warns_the_user() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Kiro, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.on_notification(crate::acp::client::NO_ASKING_MODE, json!({}));
        let events = sink.0.lock().unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].kind, "stderr");
        assert!(events[0].line.as_deref().unwrap().contains("duyệt"));
    }

    #[test]
    fn a_coded_note_carries_its_code_and_a_plain_one_does_not() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Kiro, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.note(crate::tasks::mode_failed(AgentKind::Kiro, "x"));
        session.note("Dòng của CLI".to_string());
        let events = sink.0.lock().unwrap();
        assert_eq!(events[0].kind, "stderr");
        assert_eq!(events[0].line.as_deref(), Some("Không đổi được chế độ của Kiro CLI: x"));
        assert_eq!(events[0].data, Some(json!({ "code": "task.noteModeFailed", "params": { "agent": "Kiro CLI", "detail": "x" } })));
        assert_eq!(events[1].line.as_deref(), Some("Dòng của CLI"));
        assert_eq!(events[1].data, None);
    }

    #[tokio::test]
    async fn auto_still_asks_for_commands_the_policy_cannot_read() {
        let sink = Arc::new(Recorder::default());
        let session = TaskSession::new("r", AgentKind::Claude, &std::env::temp_dir(), sink.clone(), Arc::new(Memory::default())).unwrap();
        session.set_approval(Approval::Auto);
        let answer = session.on_request("session/request_permission".into(), permission("git $'push' origin main"));
        let id = wait_permission(&sink).await;
        session.respond_permission(&id, "no", false).unwrap();
        assert_eq!(answer.await.unwrap(), selected("no"));
    }

    fn permission(command:&str)->Value {
        json!({"toolCall":{"kind":"execute","rawInput":{"command":command}},"options":[
            {"optionId":"yes","kind":"allow_once"},{"optionId":"no","kind":"reject_once"}]})
    }
    async fn fixture(steps:Vec<crate::acp::fake::Step>, rules:Vec<String>) -> (crate::acp::client::AcpClient,Arc<TaskSession>,Arc<Recorder>,crate::acp::fake::Log) {
        let sink = Arc::new(Recorder::default());
        let session = Arc::new(TaskSession::new("run",AgentKind::Claude,&std::env::temp_dir(),sink.clone(),Arc::new(Memory(Mutex::new(rules)))).unwrap());
        let (reader,writer,log) = crate::acp::fake::spawn(steps);
        let client = crate::acp::client::AcpClient::start(reader,writer,session.clone());
        client.initialize().await.unwrap(); client.new_session(&std::env::temp_dir(),json!([])).await.unwrap();
        (client,session,sink,log)
    }
    async fn wait_permission(sink:&Recorder)->String {
        tokio::time::timeout(std::time::Duration::from_secs(3),async {
            loop {
                if let Some(ev) = sink.0.lock().unwrap().iter().find(|e|e.kind == "permission") {
                    return ev.data.as_ref().unwrap()["requestId"].as_str().unwrap().to_string();
                }
                tokio::task::yield_now().await;
            }
        }).await.unwrap()
    }
    async fn prompt(client:crate::acp::client::AcpClient)->Result<String,String> {
        tokio::time::timeout(std::time::Duration::from_secs(3),client.prompt(crate::acp::fake::SESSION_ID,"task")).await.unwrap()
    }
    #[tokio::test]
    async fn fake_policy_allow_and_deny_return_only_once_options() {
        use crate::acp::fake::Step;
        for (command,option) in [("npm test","allow"),("git push","reject")] {
            let (client,session,sink,log) = fixture(vec![Step::AskPermissionFor(permission(command)["toolCall"].clone()),Step::WaitForPermissionReply,Step::End("end_turn")],vec!["npm test *".into(),"git *".into()]).await;
            assert_eq!(prompt(client).await.unwrap(),"end_turn");
            assert!(log.lock().unwrap().iter().any(|v|v["result"] == selected(option)));
            {
                let events = sink.0.lock().unwrap();
                if option == "allow" {
                    assert!(events.is_empty());
                } else {
                    // A silent denial would leave the user guessing why the agent stopped.
                    assert_eq!(events.len(), 1);
                    assert_eq!(events[0].kind, "stderr");
                    assert!(events[0].line.as_deref().unwrap().contains("git push"));
                }
            }
            session.finish().await;
        }
    }
    #[tokio::test]
    async fn fake_ask_keeps_updates_flowing_and_saves_rule_only_after_valid_allow() {
        use crate::acp::fake::Step;
        let (client,session,sink,log) = fixture(vec![Step::AskPermissionFor(permission("npm test")["toolCall"].clone()),Step::Message("still alive"),Step::WaitForPermissionReply,Step::End("end_turn")],vec![]).await;
        let turn = tokio::spawn(prompt(client));
        let id=wait_permission(&sink).await;
        assert!(!turn.is_finished());
        assert_eq!(session.respond_permission(&id,"invalid",true).unwrap_err().code,"task.invalidOption");
        assert!(session.rules.rules().unwrap().is_empty());
        session.respond_permission(&id,"allow",true).unwrap();
        assert_eq!(session.rules.rules().unwrap(),vec!["npm test *"]);
        assert_eq!(turn.await.unwrap().unwrap(),"end_turn");
        assert_eq!(session.respond_permission(&id,"allow",true).unwrap_err().code,"task.permissionEnded");
        assert!(log.lock().unwrap().iter().any(|v|v["result"] == selected("allow")));
        assert!(sink.0.lock().unwrap().iter().any(|ev|ev.kind == "message"));
        session.finish().await;
    }
    #[tokio::test]
    async fn fake_crash_clears_pending_cards() {
        use crate::acp::fake::Step;
        let (client,session,sink,_) = fixture(vec![Step::AskPermission,Step::Crash],vec![]).await;
        assert!(prompt(client).await.is_err());
        tokio::time::timeout(std::time::Duration::from_secs(3),async {
            while !session.permissions.lock().unwrap().closed {tokio::task::yield_now().await;}
        }).await.unwrap();
        assert!(session.permissions.lock().unwrap().pending.is_empty());
        assert!(sink.0.lock().unwrap().iter().any(|e|e.kind == "permission_resolved"));
    }
    #[tokio::test]
    async fn fake_cancel_while_waiting_returns_cancelled() {
        use crate::acp::fake::Step;
        let (client,session,sink,log)=fixture(vec![Step::AskPermission,Step::WaitForPermissionReply,Step::WaitForCancel,Step::End("cancelled")],vec![]).await;
        let turn=tokio::spawn(prompt(client.clone()));
        wait_permission(&sink).await;
        session.cancel_pending();
        // Let the permission reply arrive before fake starts waiting for cancel.
        tokio::time::timeout(std::time::Duration::from_secs(3),async {
            while !log.lock().unwrap().iter().any(|v|v["result"] == cancelled()) {tokio::task::yield_now().await;}
        }).await.unwrap();
        client.cancel(crate::acp::fake::SESSION_ID).unwrap();
        assert_eq!(turn.await.unwrap().unwrap(),"cancelled");
        assert!(session.permissions.lock().unwrap().pending.is_empty());
        assert_eq!(session.on_request("session/request_permission".into(),permission("ls")).await.unwrap(),cancelled());
    }
    #[tokio::test]
    async fn fake_fs_escape_and_unknown_method_return_errors() {
        use crate::acp::fake::Step;
        let (client,session,_,log) = fixture(vec![Step::Call("fs/read_text_file",json!({"path":if cfg!(windows) {"C:\\not-in-worktree\\secret"} else {"/not-in-worktree/secret"}})),Step::WaitForAnyReply,Step::Request("unknown/method"),Step::WaitForAnyReply,Step::End("end_turn")],vec![]).await;
        prompt(client).await.unwrap();
        for code in [-32000,-32601] {assert!(log.lock().unwrap().iter().any(|v|v["error"]["code"]==code));}
        session.finish().await;
    }
    #[tokio::test]
    async fn fake_updates_preserve_payload_and_report_cost() {
        use crate::acp::fake::Step;
        let tool=json!({"sessionUpdate":"tool_call","toolCallId":"one","title":"read","status":"pending","rawInput":{"path":"x"}});
        let plan=json!({"sessionUpdate":"plan","entries":[{"content":"read","priority":"high","status":"pending"}]});
        let (client,session,sink,_)=fixture(vec![Step::Message("hello"),Step::Update(tool.clone()),Step::Update(plan.clone()),Step::Update(json!({"sessionUpdate":"usage_update","used":999,"size":2000})),Step::Update(json!({"sessionUpdate":"usage_update","cost":{"amount":0.3,"currency":"USD"}})),Step::End("end_turn")],vec![]).await;
        prompt(client).await.unwrap();
        let events=sink.0.lock().unwrap();
        assert_eq!(events.iter().map(|e|e.kind).collect::<Vec<_>>(),vec!["message","progress","tool","plan","context","usage"]);
        assert_eq!(events[0].data,Some(json!({"text":"hello"})));
        assert_eq!(events[2].data,Some(tool));assert_eq!(events[3].data,Some(plan));
        assert_eq!(events[5].usage.as_ref().unwrap().cost_usd,Some(0.3));
        drop(events);session.finish().await;
    }
    #[tokio::test]
    async fn missing_once_option_never_selects_always_automatically() {
        let sink=Arc::new(Recorder::default());
        let session=TaskSession::new("run",AgentKind::Claude,&std::env::temp_dir(),sink.clone(),Arc::new(Memory(Mutex::new(vec!["npm test *".into()])))).unwrap();
        let mut p=permission("npm test");p["options"]=json!([{"optionId":"always","kind":"allow_always"}]);
        let answer=session.on_request("session/request_permission".into(),p.clone());
        let id=wait_permission(&sink).await;
        session.respond_permission(&id,"always",false).unwrap();
        assert_eq!(answer.await.unwrap(),selected("always"));
        p["toolCall"]=permission("git push")["toolCall"].clone();
        assert_eq!(session.on_request("session/request_permission".into(),p).await.unwrap(),cancelled());
    }
    #[tokio::test]
    async fn rejection_and_compound_command_never_save_rules() {
        let sink=Arc::new(Recorder::default());let memory=Arc::new(Memory::default());
        let session=TaskSession::new("run",AgentKind::Claude,&std::env::temp_dir(),sink.clone(),memory.clone()).unwrap();
        for (command,option) in [("npm test","no"),("npm test && echo ok","yes")] {
            let response=session.on_request("session/request_permission".into(),permission(command));
            let id=sink.0.lock().unwrap().iter().rev().find(|e|e.kind=="permission").unwrap().data.as_ref().unwrap()["requestId"].as_str().unwrap().to_string();
            session.respond_permission(&id,option,true).unwrap();assert_eq!(response.await.unwrap(),selected(option));
        }
        assert!(memory.rules().unwrap().is_empty());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn finish_kills_terminals_and_rejects_queued_creates() {
        let sink=Arc::new(Recorder::default());
        let session=TaskSession::new("run",AgentKind::Claude,&std::env::temp_dir(),sink,Arc::new(Memory::default())).unwrap();
        let params=json!({"command":"/bin/sh","args":["-c","exec sleep 30"]});
        let terminal=session.on_request("terminal/create".into(),params.clone()).await.unwrap();
        let queued=session.on_request("terminal/create".into(),params);
        tokio::time::timeout(std::time::Duration::from_secs(3),session.finish()).await.unwrap();
        assert_eq!(queued.await.unwrap_err().code,-32000);
        assert!(session.on_request("terminal/output".into(),terminal).await.is_err());
    }
    #[tokio::test]
    async fn sink_can_respond_reentrantly_without_deadlock() {
        #[derive(Default)]
        struct ReplySink {session:Mutex<Option<std::sync::Weak<TaskSession>>>, events:Mutex<Vec<&'static str>>}
        impl EventSink for ReplySink {
            fn emit(&self,event:AgentEvent) {
                self.events.lock().unwrap().push(event.kind);
                if event.kind=="permission" {
                    let session=self.session.lock().unwrap().as_ref().unwrap().upgrade().unwrap();
                    session.respond_permission(event.data.as_ref().unwrap()["requestId"].as_str().unwrap(),"yes",false).unwrap();
                }
            }
        }
        let sink=Arc::new(ReplySink::default());
        let session=Arc::new(TaskSession::new("run",AgentKind::Claude,&std::env::temp_dir(),sink.clone(),Arc::new(Memory::default())).unwrap());
        *sink.session.lock().unwrap()=Some(Arc::downgrade(&session));
        assert_eq!(session.on_request("session/request_permission".into(),permission("npm test")).await.unwrap(),selected("yes"));
        assert_eq!(*sink.events.lock().unwrap(),vec!["permission","permission_resolved"]);
    }

    #[tokio::test]
    async fn finish_rejects_queued_filesystem_requests_and_late_updates() {
        let root=std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());std::fs::create_dir(&root).unwrap();
        let sink=Arc::new(Recorder::default());
        let session=TaskSession::new("run",AgentKind::Claude,&root,sink.clone(),Arc::new(Memory::default())).unwrap();
        let path=root.join("late");
        let write=session.on_request("fs/write_text_file".into(),json!({"path":path,"content":"late"}));
        let read=session.on_request("fs/read_text_file".into(),json!({"path":path}));
        session.finish().await;
        assert_eq!(write.await.unwrap_err().code,-32000);
        assert_eq!(read.await.unwrap_err().code,-32000);
        assert!(!path.exists());
        session.on_notification("session/update",json!({"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"late"}}}));
        assert!(sink.0.lock().unwrap().is_empty());std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn finish_waits_for_already_admitted_event_delivery() {
        struct BlockingSink { entered:tokio::sync::Notify, release:Mutex<std::sync::mpsc::Receiver<()>> }
        impl EventSink for BlockingSink {
            fn emit(&self,_event:AgentEvent) {self.entered.notify_one();self.release.lock().unwrap().recv().unwrap();}
        }
        let (release,receiver)=std::sync::mpsc::channel();
        let sink=Arc::new(BlockingSink {entered:tokio::sync::Notify::new(),release:Mutex::new(receiver)});
        let session=Arc::new(TaskSession::new("run",AgentKind::Claude,&std::env::temp_dir(),sink.clone(),Arc::new(Memory::default())).unwrap());
        let cloned=session.clone();
        let emitter=std::thread::spawn(move ||cloned.on_notification("session/update",json!({"update":{"sessionUpdate":"plan","entries":[]}})));
        sink.entered.notified().await;
        let cloned=session.clone();let mut finish=tokio::spawn(async move {cloned.finish().await});
        assert!(tokio::time::timeout(std::time::Duration::from_millis(20),&mut finish).await.is_err());
        release.send(()).unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(1),finish).await.unwrap().unwrap();emitter.join().unwrap();
    }
}

/// The `context` event of Claude's `get_context_usage` answer (`_tg/context`). Fields the
/// answer lacks are left out; `mcpTools` are counted per server.
fn claude_context(table:&Value) -> Value {
    let mut event = serde_json::Map::new();
    event.insert("used".into(), table["totalTokens"].clone());
    event.insert("size".into(), table["maxTokens"].clone());
    event.insert("percent".into(), table["percentage"].clone());
    event.insert("source".into(), json!("claude"));
    if let Some(at) = table["autoCompactThreshold"].as_u64() { event.insert("autoCompactAt".into(), json!(at)); }
    let list = |key:&str| table[key].as_array().cloned().unwrap_or_default();
    let categories: Vec<Value> = list("categories").iter().filter_map(|c| {
        let name = c["name"].as_str()?;
        let mut item = json!({"name": name, "tokens": c["tokens"].as_u64().unwrap_or(0)});
        for key in ["id", "kind"] { if let Some(v) = c[key].as_str() { item[key] = json!(v); } }
        Some(item)
    }).collect();
    if !categories.is_empty() { event.insert("categories".into(), json!(categories)); }
    let files: Vec<Value> = list("memoryFiles").iter().filter_map(|f| {
        Some(json!({"path": f["path"].as_str()?, "tokens": f["tokens"].as_u64().unwrap_or(0)}))
    }).collect();
    if !files.is_empty() { event.insert("memoryFiles".into(), json!(files)); }
    let mut servers: Vec<(String, u64, u64)> = Vec::new();
    for tool in list("mcpTools") {
        let server = tool["serverName"].as_str().map(str::to_string)
            .or_else(|| tool["name"].as_str().and_then(|n| n.strip_prefix("mcp__")).and_then(|n| n.split("__").next()).map(str::to_string));
        let Some(server) = server else { continue };
        let tokens = tool["tokens"].as_u64().unwrap_or(0);
        match servers.iter_mut().find(|s| s.0 == server) {
            Some(s) => { s.1 += 1; s.2 += tokens; }
            None => servers.push((server, 1, tokens)),
        }
    }
    if !servers.is_empty() {
        event.insert("mcpTools".into(), json!(servers.iter().map(|(server, count, tokens)| json!({"server": server, "count": count, "tokens": tokens})).collect::<Vec<_>>()));
    }
    Value::Object(event)
}
