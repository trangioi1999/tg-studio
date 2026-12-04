# Kiến trúc TG Studio

Ghi chú chi tiết theo từng phần (vòng đời phiên, usage, layout, terminal…) nằm ở `docs/internals.md`.

```
Angular UI (signals, src/app/)
   │  AgentBackend: invoke('start_agent' | 'start_task' | 'send_message' | 'stop_agent' | 'get_diff' | 'commit_files' | …)
   │  listen('agent-event')
   ▼
Rust core (Tauri 2, src-tauri/src/)
   ├─ agents/        danh sách agent (adapters), dò CLI (detect), model và lệnh (options)
   ├─ tasks/         headless.rs: Chỉ hỏi qua CLI (Codex) · mod.rs: vòng đời task · session.rs: TaskSession
   │                 (định tuyến yêu cầu của agent, thẻ duyệt, subagent) · changes.rs: diff, commit, tệp
   │                 bridge_env.rs: tool tg-bridge · delegate.rs: agent con · warm.rs: phiên mở sẵn
   ├─ acp/           conn.rs: trait AgentConn · client.rs: phiên ACP (JSON-RPC, fs + terminal cho agent)
   │                 claude_conn.rs: ClaudeConn, nói stream-json của `claude -p`, dịch sang ACP
   ├─ workspace/     project, worktree (bản nháp và ảnh chụp thư mục), diff, compose (ghép), files
   ├─ integrations/  tg-bridge, MCP, skills, policy (lệnh nào tự cho phép, tự từ chối, hay hỏi)
   ├─ usage/         dòng JSON → Usage chuẩn hóa, hạn mức Claude, sổ usage
   ├─ store/         lịch sử và cài đặt (SQLite), mỗi loại bản ghi một tệp
   └─ system/        PATH từ login shell, tài nguyên, chẩn đoán, phiên bản
   │  spawn (stdio)
   ▼
Agent CLI: claude · codex · gemini · kiro-cli
```

Đường chạy của một task (mọi chế độ: Chỉ hỏi, Hỏi trước, Tự làm):

```
start_task ─ uses_native(agent)? ─ có (Claude) ─► claude -p --input-format stream-json … --permission-prompts host
   │                                                 --permission-mode plan|default|acceptEdits [--resume] [--mcp-config]
   │                                                 └─ ClaudeConn ─┐
   └─ không (Codex, Gemini, Kiro; Claude khi TG_CLAUDE_ACP=1) ─► adapter ACP ─ AcpClient ─┤
                                                                                         ▼
                                       drive_session(&dyn AgentConn) ─ TaskSession (quyền, policy, SQLite, usage, agent con)
```

Chỉ hỏi của Codex vẫn là `codex exec` qua `tasks/headless.rs` (`start_agent`); của Gemini/Kiro là task ACP `deny` trong bản nháp tạm.

## Hợp đồng sự kiện `agent-event`

```ts
{ runId, agent: 'claude'|'codex'|'gemini'|'kiro',
  kind: 'started'|'log'|'stderr'|'usage'|'exit'|'limits'|'message'|'tool'|'plan'
      |'permission'|'permission_resolved'|'bridge'|'user'|'turn_end'|'commands',
  line?, usage?, code?, atMs, data? }
```

`started` có thể mang `data.parent` (run con của một agent khác) và `data.subagent` (subagent có sẵn của Claude). `bridge` mang tool của tg-bridge trong `data.tool`: `report_progress`, `handoff_to`, `delegate`, `delegate_done`. `turn_end` kết thúc một câu (run về `idle`); `exit` chỉ phát khi tiến trình kết thúc.

`usage` luôn được chuẩn hóa:

| Trường | Ý nghĩa |
|---|---|
| `inputTokens` | input **không** tính phần cache |
| `cachedInputTokens` | input đọc từ cache |
| `outputTokens` | output |
| `costUsd` | chỉ có khi CLI tự báo (Claude Code) |
| `cumulative` | `true`: số tổng của lượt chạy → thay thế; `false`: số của 1 turn → cộng dồn |

Nguồn số liệu từng agent:

| Agent | Dòng chứa usage |
|---|---|
| Claude Code | `{"type":"result", "usage":{…}, "total_cost_usd":…}` (dòng cuối) |
| Codex | `{"type":"turn.completed", "usage":{input_tokens, cached_input_tokens, output_tokens}}` |
| Gemini CLI | `{"type":"result", "stats":{"models":{…:{"tokens":{…}}}}}` |
| Kiro CLI | chưa có — giai đoạn 1/3 |

## Lỗi của lõi (`AppError`)

Mọi lệnh Tauri trả `Result<T, AppError>` (`src-tauri/src/error.rs`, khớp `AppError` trong `src/app/core/protocol.ts`):

```ts
{ code: 'workspace.pathMissing', params: { path: '/x' }, message: 'Đường dẫn không tồn tại: /x' }
```

- `code`: `<module>.<tên>` theo thư mục Rust (`workspace`, `task`, `system`, `store`, `agents`, `usage`, `integrations`, `acp`); `unknown` cho lỗi chưa gắn mã (`From<String>`).
- `message`: câu tiếng Việt cho log, `eprintln!`, gói Chẩn đoán và CLI.
- Tạo bằng `app_err!("mã", "câu {x}", x = …)`: tham số vừa điền vào câu vừa vào `params` (chuỗi).
- UI: `errorText(e)` tra `err.<code>` trong từ điển (`src/app/i18n/*/errors-*.ts`), không có thì hiện `message`; `errorCode(e)` để so. `npm run check:i18n` bắt mã thiếu khoá và khoá thừa.
- Không dùng cho lỗi trả về agent: `bridge::call_tool` và `ToolEnv` vẫn `Result<_, String>`.
- Ghi chú lõi tự viết lên run (`TaskSession::note`, `tasks::note_event`): event `stderr` với `line` tiếng Việt (lưu SQLite như log gốc) và, nếu có mã, `data: { code, params }` để UI dịch.

## Thêm một agent mới

1. Thêm biến thể vào `AgentKind` (`agents/adapters.rs`): tên, binary, tham số headless.
2. Thêm hàm `parse_*` trong `usage/mod.rs` + test.
3. Thêm vào `AgentId`, `AGENT_META` và `AGENT_IDS` (`src/app/core/protocol.ts`), `PRICES` (`services/usage/pricing.ts`), `MockBackend.detectAgents`, và nhánh trong `features/chat/conversation/describe-line.ts`. Thêm vào `AgentKind::ALL` ở bước 1.
4. Ghi output thật của CLI vào `src-tauri/tests/fixtures/<agent>/<version>/` và thêm contract test.

## Task (ACP và `claude -p`)

Mỗi task có một tiến trình agent (adapter ACP, hoặc `claude -p` với Claude) và một nơi làm việc (`Worktree`):

- **Thư mục hiện tại** (`direct`, mặc định): agent sửa thẳng thư mục của người dùng. `branch` rỗng, `base` là tree chụp thư mục lúc bắt đầu (`worktree::direct`, index tạm trong git dir `tg-direct/`), nên diff chỉ có phần agent sửa, không lẫn phần người dùng đang làm dở.
- **Bản nháp** (`draft`): git worktree riêng trong `<repo>/.tg/worktrees/<run-id>`, nhánh `tg/<agent>/…`, tạo từ nhánh người dùng chọn.

Tab Thay đổi làm việc theo tệp như Git. `diff::pending` so nơi làm việc với tree "đã nhận" (`tg-accepted`, hoặc `tg-direct/<run>.accepted`) vì agent có thể tự `git add`/`commit`. `commit_files` commit đúng các tệp đã chọn (`git commit --only`, giữ phần người dùng tự stage) rồi `mark_committed` cập nhật tree đã nhận của mọi run direct trong repo. `revert_files` trả tệp về tree đó (trước khi agent sửa, không về HEAD). `own_changes` là tệp chưa commit mà agent không đụng. Bản nháp thì "Áp vào thư mục" (`accept_all`) một lần rồi commit.

Claude chạy thẳng `claude -p` (`ClaudeConn`, `acp/claude_conn.rs`): `AgentKind::native_args` luôn kèm `--permission-mode` theo quyền và `--permission-prompts host` (cùng `--permission-prompt-tool stdio`), nên mọi lần dùng tool cần duyệt đến app thành `can_use_tool` dù thiết lập của người dùng là tự duyệt. Chỉ hỏi là task `deny` làm thẳng trong thư mục (`plan` + app từ chối mọi yêu cầu), đổi quyền giữa phiên là `set_permission_mode` (`TaskSession::set_mode_hook`). MCP và tg-bridge (token `reserve` rồi `bind`) đi vào `--mcp-config <tệp 0600>`. Nối lại phiên là `--resume <id>`; tệp phiên không còn trong `~/.claude/projects/*/`, hoặc CLI từ chối (in `result` lỗi rồi thoát), thì chạy lại không `--resume` và gửi kèm tóm tắt. Chỉ hỏi không lấy phiên mở sẵn, để luôn có `--permission-mode plan` trên dòng lệnh. `TG_CLAUDE_ACP=1` cho Claude chạy lại qua `claude-agent-acp`.

Adapter Claude (`claude-agent-acp`, khi `TG_CLAUDE_ACP=1`) tự sửa file và chạy lệnh bằng tool của Claude Code, không gọi `fs/*` hay `terminal/*` của app. File vẫn chỉ được ghi trong worktree vì `cwd` của phiên là worktree, và mọi lần sửa đều qua thẻ duyệt. Claude tự cho phép lệnh chỉ-đọc (`cat`, `ls`…) mà không hỏi app.

Usage của task: `usage_update` chỉ có chi phí (và độ đầy context), token nằm trong `usage` của kết quả `session/prompt`. `TaskSession::turn_finished` ghép hai nguồn thành một event `usage` cumulative.

Bố cục (theo `docs/superpowers/specs/2026-11-04-chat-first-design.md`): cột trái là dự án → cuộc trò chuyện (`ThreadList`), giữa là chat (`AgentPanel`, thẻ duyệt ghim trên ô chat, agent con lồng trong tin nhắn), phải là cây tệp và các tab tệp, Thay đổi, So sánh (`SidePanel`). Thanh tiêu đề cho đổi thư mục làm việc (`open_project` kiểm tra đường dẫn, trả về thư mục gốc, nhánh và trạng thái Git).

Editor: `workspace/files.rs` liệt kê, đọc và ghi file trong worktree (đường dẫn tương đối, không đụng `.git`, từ chối symlink ra ngoài). Ghi bị từ chối khi agent đang chạy. Vạch màu tính ở UI từ hunk của `get_diff` (`features/editor/line-marks.ts`). Monaco bundle cục bộ, tải lazy, chỉ có worker cơ bản và tô màu Monarch. Khi agent đang chạy, editor đi theo `RunsService.activity` (tệp agent vừa đọc/sửa, từ event `tool`) và nạp lại tệp ngay khi tool sửa file hoàn tất.

Chạy song song: chế độ *Song song* gọi `start_task` cho từng agent với cùng một `group` (lưu ở cột `task_id`). Mỗi run vẫn có worktree, nhánh và tiến trình adapter riêng; `worktree::create` khóa trong tiến trình để các lần tạo cùng lúc không ghi đè `info/exclude`. Màn So sánh gọi `accept_all`: áp toàn bộ thay đổi của một run (cả file nhị phân) thành một patch, kiểm tra trước trên cả repo và worktree, nên hoặc áp hết hoặc không áp gì. Lựa chọn của nhóm nằm trong `RunsService.choices`, nên rời màn So sánh không làm mất bước commit.

Ghép thủ công (`workspace/compose.rs`): hunk chọn từ nhiều run của một nhóm được áp vào một worktree `mix` tạo từ base chung; lệnh kiểm tra của người dùng chạy trong đó; "Dùng bản ghép" đi qua `accept_all` như một run. Bản ghép không lưu qua lần mở app.

Quyền: `git push`, merge và `gh pr merge` luôn bị từ chối. Lệnh khớp rule "Always allow" được tự cho phép; lệnh ghép và các lệnh chạy được mã tùy ý (`bash`, `python`, `npx`…) không bao giờ có rule. UI không gửi option `allow_always` của agent, vì agent mới quyết định option đó bao trùm những gì.

## Hạn mức gói (Claude)

`claude -p --output-format stream-json` phát `rate_limit_event`; `rate_limit_info.unifiedWindows` có `five_hour`, `seven_day`… với `utilization` (0–1) và `resetsAt` (giây). `usage::parse_limits` đổi thành `LimitWindow`, `tasks/headless.rs` phát event `limits`, `store/` giữ bản mới nhất mỗi agent (bảng `account_limits`, schema v3) và `account_limits` trả lại khi mở app. Task của Claude (mọi chế độ) chạy qua `ClaudeConn` (`claude -p` stream-json), đọc `rate_limit_event` ngay trên stdout và chuyển thành `usage_update._meta["_claude/rateLimit"]`, nên task Sửa code cũng có số. Chỉ đường adapter cũ (`TG_CLAUDE_ACP=1`) mới thiếu: adapter ACP chỉ chuyển tiếp event này khi nó đến sau phản hồi đầu tiên của model. Đăng nhập bằng API key thì không có cửa sổ nào, UI không hiện số.

## Usage ledger, giá và ngân sách

`store/` schema v5: `prices` (giá theo agent, có `from_ms`), `settings` (ngân sách, JSON), `mcp_servers`. `usage_report(since)` trả về các lượt chạy với usage cuối cùng (cùng cách gộp như UI). Chi phí: số CLI báo luôn thắng; không có thì ước tính bằng giá có hiệu lực lúc lượt chạy **bắt đầu** (`services/usage/pricing.ts`), nên đổi giá không đổi số cũ. `BudgetService` dừng run vượt ngân sách mỗi task và chặn việc mới khi chạm ngân sách ngày; vì nhiều agent chỉ báo chi phí khi xong, việc dừng chỉ xảy ra khi đã có số. Biểu đồ dùng `AGENT_META[agent].chart`: cùng sắc độ với màu agent nhưng độ sáng đã qua kiểm tra của `validate_palette.js` (dải sáng, tách màu cho người mù màu ΔE ≥ 8, tương phản) trên nền tối.

## MCP và Skills

`integrations/mcp.rs`: server lưu trong bảng `mcp_servers` (JSON). Khi một task ACP bắt đầu, `drive` lấy các server bật cho agent đó và gửi trong `session/new`; server http chỉ gửi khi `initialize` của agent báo `mcpCapabilities.http`, nếu không thì ghi một dòng vào log. Claude (headless và task `claude -p`) nhận `--mcp-config <tệp>`: `mcp::ConfigFile` ghi JSON (có token, header) vào tệp quyền 0600 trong app data, xoá khi tiến trình kết thúc, vì ai trên máy cũng đọc được argv qua `ps` (không dùng `--strict-mcp-config`, nên cấu hình riêng của người dùng vẫn chạy). `integrations/skills.rs`: thư viện ở `<app data>/skills/<tên>/SKILL.md`; cài vào `<repo>/.claude/skills` hoặc `~/.claude/skills`, bản khác sẵn có được chép thành `SKILL.md.bak-<ms>` trước.

## tg-bridge

`integrations/bridge.rs`. Khi một task ACP bắt đầu (và tg-bridge đang bật, cài đặt `bridge`), `tasks/mod.rs` đăng ký một `TaskEnv` với `BridgeHub` để lấy token, rồi thêm server stdio `tg-bridge` vào `session/new`: lệnh là chính file chạy của app với `--mcp-bridge`, env `TG_BRIDGE_ADDR` + `TG_BRIDGE_TOKEN`. `main.rs` xử lý cờ này **trước** khi Tauri khởi động (nếu không, plugin single-instance sẽ chuyển sang cửa sổ đang mở). Tiến trình bridge nói MCP qua stdio và chuyển mỗi `tools/call` thành một dòng JSON gửi tới `BridgeHub` (TCP, chỉ 127.0.0.1); hub tra token ra `TaskEnv` của run, token bị thu hồi khi run kết thúc.

Tool: `report_progress`, `handoff_to`, `delegate` thành event `bridge` (UI: thanh tiến độ, thẻ/hàng chờ "Chuyển việc"); `write_note`/`read_notes` dùng bảng `bridge_notes` (schema v6) theo phạm vi task = nhóm song song, không thì run gốc của worktree (các bước pipeline dùng chung); `request_approval` hiện thẻ duyệt qua `TaskSession::ask`; `get_task_context` trả về yêu cầu, worktree, tệp đã đổi. Policy tự cho phép tool `mcp__tg-bridge__*` (chúng chỉ ghi/đề xuất). Để đỡ tốn token, `tools/list` mặc định là bộ gọn (`tools_for(child, full)`): bỏ `report_progress`, `get_task_context`, `request_approval` (app đã có tiến độ từ stream, yêu cầu là prompt, agent tự hỏi quyền); ba tool này vẫn chạy nếu được gọi, và `TG_BRIDGE_TOOLS=full` khi mở TG Studio thì liệt kê lại. Mô tả tool ngắn và nói khi nào *không* gọi. `claude -p` chạy với `ENABLE_TOOL_SEARCH=true` (trừ khi đã đặt) để schema tool MCP chỉ nạp khi model tìm tới. Chấp nhận chuyển việc: agent mới làm tiếp trong worktree của run đề xuất nếu run đó đã xong, không thì một task mới.

## Agent con

`delegate` / `wait_delegated` / `resolve_delegated` (`tasks/bridge_env.rs`) cho agent giao một phần việc cho agent khác chạy song song. Quyền theo phiên cha: Hỏi trước hiện thẻ qua `TaskSession::ask`, Tự động chạy luôn, Chỉ hỏi từ chối. Tối đa 3 agent con đang chạy mỗi cha; agent con có `TG_BRIDGE_CHILD=1` nên không thấy tool giao việc và `handoff_to`. `stop_agent` dừng cả con. Cha không cần giữ lượt chờ `wait_delegated`: khi mọi việc con xong, `tasks::wake_parent` đợi lượt của cha kết thúc (hỏi lại mỗi 3 s, tối đa 2 giờ) rồi gửi kết quả thành một tin nhắn (`delegate::wake_message`); việc cha đã thấy qua `delegate` hay `wait_delegated` (`Delegation.reported`) không gửi lại.

Run con theo nơi làm việc của cha (`place_for`). Cha làm thẳng trong thư mục thì con cũng vậy, xong chỉ xoá sổ `tg-direct/` của con (diff của cha đã có phần con sửa). Cha ở bản nháp thì lõi chụp thư mục cha (`delegate::snapshot`: commit tạm trên HEAD, không đổi nhánh hay index), mở con trong `Place::Snapshot`, một lượt; xong thì `delegate::merge_back` gộp 3 chiều từng tệp (`git merge-file`), xung đột giữ bản nháp con và báo `conflicts` để cha tự gộp.

Run con có `parent_run_id` (schema v11) và cùng `thread` với cha. UI ẩn nó khỏi dòng chính và hiện trong `tg-delegations`, ngay chỗ cha đã giao, từ event `bridge` `delegate`/`delegate_done`.

Subagent có sẵn của Claude Code: `AcpClient` khai báo `clientCapabilities.subagents`, adapter gửi `subagent_update` và cập nhật của phiên con với `sessionId` riêng; `TaskSession` chuyển chúng sang run `<cha>~n` (`EventSink::child_run`/`child_finished`, `Store::insert_child_run`). Chưa chạy thật với adapter.

## Lịch sử lượt chạy

`tasks/headless.rs` ghi mọi event vào `tg-studio.db` trong thư mục dữ liệu của app, trước khi phát lên UI. Khi khởi động: lượt còn `running` chuyển thành `interrupted`, và nếu không mở được file thì app dùng DB trong bộ nhớ, chỉ mất lịch sử. UI nạp lại 100 lượt gần nhất qua `list_runs`; các lượt này có `restored: true` nên không tính vào usage của phiên hiện tại.

## Tài khoản, gateway và proxy

Mỗi tài khoản khác "Mặc định" có thư mục `<app data>/accounts/<id>/`, chạy agent với `CLAUDE_CONFIG_DIR` (Claude: Keychain tách theo hash của thư mục, `Claude Code-credentials-<8 ký tự>`) hoặc `CODEX_HOME`. Thứ tự ưu tiên của Claude (thử bằng máy chủ giả, 2.1.334): `--settings` > `settings.json` của thư mục cấu hình > biến môi trường, nên gateway (tg-gateway: `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN`; cc-gateway: `ANTHROPIC_BASE_URL` + `ANTHROPIC_CUSTOM_HEADERS: X-Proxy-Token`) đi qua tệp `--settings`. `accounts::launch` dựng biến môi trường và tệp đó; mọi nơi spawn agent (task, phiên mở sẵn, Chỉ hỏi headless, dò model/lệnh) dùng nó qua `tasks::Cmd`. Run lưu `account_id` (schema v12), nối lại dùng tài khoản của run. Proxy (`system/proxy.rs`) thêm `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY`/`NO_PROXY` (luôn có `localhost,127.0.0.1,::1`) cho các agent đã chọn. Codex 0.166 đã bỏ `wire_api = "chat"`, nên Codex chưa đi qua tg-gateway (chỉ có `/v1/chat/completions`).

## Ranh giới an toàn

Agent và mọi thứ nó đọc (repo, README, trang web) là không tin cậy: có thể bị prompt injection.

- **Webview:** CSP chặt trong `tauri.conf.json` (`csp`/`devCsp`, không tải gì từ mạng; `style-src` để `'unsafe-inline'` cho Monaco nên `dangerousDisableAssetCspModification: ["style-src"]`). `tg-markdown` biến ảnh thành link (bấm chỉ chép) và hiện HTML thô thành chữ, vì một ảnh có thể mang bí mật ra ngoài trong URL. Test `csp_keeps_the_webview_offline` khoá CSP.
- **`integrations/policy.rs`:** danh sách cấm (`git push`/`merge`, `gh pr merge`, `gh api …merge`, alias `git -c alias.x=push`) là lớp chống nhầm lẫn, **không phải ranh giới**: shell có vô số cách viết khác (alias của người dùng, script). Lệnh bộ đọc không chắc (`must_ask`: quote lỗi, `$`/glob ở vị trí chương trình hoặc subcommand git/gh, `git -c`/`--config-env`) luôn hiện thẻ, kể cả ở Tự động, và không quy tắc nào cho qua. `rule_for` không bao giờ đề xuất quy tắc kiểu `git *`: chương trình có subcommand phải nêu subcommand, cờ đứng trước thì không có quy tắc, subcommand chạy được mọi thứ (`git config`, `gh api`, `npm exec`, `docker run`…) không có quy tắc; `rule_matches` bỏ qua quy tắc rộng đã lưu từ bản cũ và các tuỳ chọn chạy chương trình (`git rebase -x`, `cargo --config`, `make VAR=`…).
- **`terminal/create`:** quyền `deny` và danh sách cấm áp cả ở đây, phòng adapter chạy lệnh mà không xin quyền trước. Phiên không có mode `default` để xin duyệt thì log một dòng cảnh báo (`client::NO_ASKING_MODE`).
- **tg-bridge tự cho phép** chỉ khi `_meta.claudeCode.toolName` của adapter là tool `mcp__tg-bridge__…`, không dựa vào `title` (model viết được).
- **Git của app:** mọi lệnh git app tự chạy kèm `worktree::SAFE_GIT` (`-c core.fsmonitor=false`), vì thư mục mở ra có thể mang `.git/config` lạ. Hook vẫn bật (commit từ app là của người dùng). `Sandbox::resolve` (`fs/*` và `cwd` của terminal) từ chối mọi thành phần `.git`. Còn lại: filter `clean`/`smudge` trong `.git/config` của một repo lạ vẫn chạy khi git đọc tệp; chỉ mở thư mục bạn tin.
- **Bí mật:** cấu hình MCP của Claude đi qua tệp 0600 (`mcp::ConfigFile`), không qua argv. Gói chẩn đoán lọc token (`diagnostics::redact`) và rút gọn thư mục home thành `~`. Cổng loopback của tg-bridge giới hạn dòng 256 KiB, chờ tối đa 15 s, 64 kết nối.
- **Tài khoản và proxy:** bí mật của tài khoản (key, token gateway, token cc-gateway, header có `secret`/`token`) và mật khẩu proxy chỉ nằm trong Keychain (`accounts::secrets`, service `tg-studio`); SQLite chỉ giữ tên khoá. Khi chạy, chúng vào tệp `--settings` 0600 (`accounts::launch::SettingsFile`, xoá khi run xong) hoặc biến môi trường của tiến trình con, không bao giờ vào argv. `curl` của Kiểm tra kết nối nhận header qua tệp `-K` 0600. Khoá dán vào bị chặn nếu đổi cách chạy cả tiến trình (`PATH`, `NODE_OPTIONS`, `DYLD_*`…), thư mục cấu hình, hoặc quyền/hook (`accounts::blocked`, cả UI lẫn lõi). Gói Chẩn đoán chỉ có loại tài khoản, tên khoá và chế độ proxy.
- **Thiết lập Claude ở cấp dự án (chưa xử lý):** `.claude/settings.json` của một repo lạ có thể có `permissions.allow` (ví dụ `Bash(touch *)`); Claude Code áp nó nên adapter có thể không xin quyền và thẻ duyệt, danh sách cấm của app đều bị vượt. Chưa có cờ rẻ để tắt riêng phần này: `--setting-sources` cũng bỏ skill và lệnh của dự án. Với repo không rõ nguồn, đọc `.claude/settings.json` trước khi giao việc.

## Đổi frontend sau này

UI chỉ nói chuyện với lõi qua `AgentBackend` (`src/app/core/backend.ts`) và các kiểu trong `core/protocol.ts`.
Một frontend khác (React, web dashboard…) chỉ cần tái dùng hai hợp đồng đó; phần Rust giữ nguyên.
