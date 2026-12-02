# Tài khoản, gateway và proxy: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mỗi agent (Claude, Codex) có nhiều tài khoản cùng đăng nhập sẵn, đổi bằng một lần bấm; Claude đi được qua tg-gateway (loại tài khoản) và cc-gateway (công tắc trên tài khoản gói); cấu hình dán bằng JSON tự tách key-value, bí mật vào Keychain; có proxy mạng tuỳ chọn. Không cấu hình gì thì agent chạy như hiện nay.

**Architecture:** Lõi Rust có module `accounts/` giữ danh sách tài khoản (bảng `settings`, key `accounts`), bí mật trong Keychain (crate `keyring`), mỗi tài khoản không phải "Mặc định" có thư mục cấu hình riêng `<app data>/accounts/<id>/` dùng làm `CLAUDE_CONFIG_DIR` hoặc `CODEX_HOME`. Một hàm `accounts::launch` dựng phần môi trường cho tiến trình con (biến môi trường + tệp `--settings` 0600 sống tới khi run xong), gọi ở mọi chỗ spawn agent. Run lưu `account_id` (schema v12) để nối lại đúng tài khoản. UI có `AccountsService`, tab Cài đặt › Tài khoản, phần tài khoản trong ô chọn agent, tab Cài đặt › Mạng.

**Tech Stack:** Rust (Tauri 2, rusqlite, tokio, thêm `keyring` 3), Angular 22 signals, Vitest.

**Spec:** mockup https://claude.ai/artifact/B55ZgF2Ec8L2dPf1L6x6Vb (phần 1, 2, 2b, 3, 5) và các quyết định dưới đây.

## Đã kiểm chứng với CLI thật (2026-12-02)

- Claude Code 2.1.334: khi có `CLAUDE_CONFIG_DIR`, Keychain dùng service `Claude Code-credentials-<sha256(dir)[0..8]>`. Mỗi thư mục là một đăng nhập riêng, chạy song song được.
- Thứ tự ưu tiên của Claude (thử bằng máy chủ giả): `--settings <file>` > `settings.json` của thư mục cấu hình > biến môi trường của tiến trình. Vì vậy cấu hình gateway phải đi qua `--settings`, không chỉ biến môi trường.
- `claude auth status --json`: `loggedIn`, `authMethod`, `email`, `subscriptionType`, `planTier`, `orgName`. `claude auth login --claudeai|--console` mở trình duyệt.
- Codex 0.166: `CODEX_HOME` đổi cả `auth.json`, `config.toml`, `sessions/`. `codex login` (trình duyệt), `codex login --with-api-key` đọc key từ stdin, `codex login status`. `wire_api = "chat"` đã bị bỏ, nên Codex **chưa** đi qua tg-gateway (tg-gateway chỉ có `/v1/chat/completions`).

## Global Constraints

- Tài khoản "Mặc định" của mỗi agent là cấu hình hiện có (`~/.claude`, `~/.codex`), không đặt biến nào; khi chưa có tài khoản nào khác, mọi lệnh spawn giữ nguyên như trước (test chặn).
- Phiên đang chạy giữ tài khoản cũ; đổi tài khoản chỉ áp cho phiên mới. Cuộc trò chuyện đang mở đổi tài khoản thì mở phiên mới kèm `recap` (đường có sẵn của đổi agent).
- Bí mật (key, token, header chứa `secret`/`token`/`key`/`password`, mật khẩu proxy) chỉ ở Keychain: không vào SQLite, không lên dòng lệnh, không vào gói Chẩn đoán, không gửi lên UI trừ khi bấm **Hiện** (`reveal_account_secret`). Tệp `--settings` chứa bí mật là 0600 và bị xoá khi run xong (theo mẫu `mcp::ConfigFile`).
- Khoá cấu hình bị chặn khi dán: `PATH`, `NODE_OPTIONS`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `HOME`, `SHELL`, mọi khoá bắt đầu `DYLD_`/`LD_`, `permissions`, `hooks`, `apiKeyHelper`, `statusLine`, `mcpServers`. Bỏ qua và báo lý do, không chặn nút Lưu.
- Mọi tiến trình con vẫn qua `env::command`/`env::std_command` và `env::login_path()`.
- Chuỗi UI qua `t()` (vi + en), lỗi lõi qua `app_err!` có khoá `err.<mã>` ở `errors-*.ts` cả hai thứ tiếng. CSS mới nằm cuối `src/styles.scss`, tiền tố `ac-` (tài khoản) và `nw-` (mạng).
- Kiro, Gemini: chỉ có "Mặc định" trong bản này (chưa biết nơi chúng lưu đăng nhập).
- Ngoài phạm vi: tài khoản theo dự án, thẻ "chạm hạn mức thì chuyển", credit Kiro của tg-gateway, Codex qua gateway. Ghi vào `docs/02-roadmap.md`.

## Review Focus

1. Người dùng đã có `ANTHROPIC_BASE_URL` trong `~/.claude/settings.json`: tài khoản Mặc định vẫn đi qua đó như ngoài terminal; tài khoản khác (thư mục riêng) không bị ảnh hưởng. Test: `launch_default_sets_nothing`, `launch_account_uses_own_dir`.
2. Nối lại cuộc trò chuyện cũ sau khi đã đổi tài khoản: phải dùng tài khoản của run (cột `account_id`), và `session_saved` tìm trong thư mục của tài khoản đó, không trong `~/.claude`. Test: `resume_uses_run_account_dir`.
3. Tài khoản bị xoá trong khi lịch sử còn run của nó: nối lại rơi về phiên mới kèm tóm tắt, không lỗi. Test: `launch_unknown_account_falls_back_to_default`.
4. Dán JSON hỏng, dán `.env` có dấu nháy và dòng chú thích, dán JSON có số/boolean: bảng hiện lỗi đọc được hoặc chuỗi hoá giá trị. Test trong `config-paste.spec.ts`.
5. Proxy đã bật nhưng gateway là `localhost`: `NO_PROXY` mặc định có `localhost,127.0.0.1,::1`. Test: `proxy_env_keeps_localhost_direct`.

---

### Task 1: Lõi tài khoản (model, lưu trữ, Keychain)

**Files:**
- Create: `src-tauri/src/accounts/mod.rs`, `src-tauri/src/accounts/secrets.rs`
- Modify: `src-tauri/Cargo.toml` (thêm `keyring = { version = "3", features = ["apple-native", "windows-native", "linux-native"] }`), `src-tauri/src/lib.rs` (module, `init`, lệnh), `src-tauri/src/store/` (hàm `setting`/`set_setting` nếu chưa có)
- Test: trong `accounts/mod.rs`

**Interfaces:**
- Produces:
  - `pub enum AccountKind { Subscription, ApiKey, Gateway }` (serde `camelCase`)
  - `pub struct ConfigItem { key: String, value: Option<String>, secret: bool, target: Target }`, `pub enum Target { Env, Settings }`; giá trị của mục `secret` luôn `None` khi lưu và khi gửi lên UI.
  - `pub struct Account { id: String, agent: AgentKind, name: String, kind: AccountKind, items: Vec<ConfigItem>, via_gateway: Option<ViaGateway>, created_at: u64 }`, `pub struct ViaGateway { url: String, enabled: bool }` (token của cc-gateway là bí mật `cc-token`).
  - `pub struct AccountsState { accounts: Vec<Account>, active: BTreeMap<AgentKind, String> }`; id `"default"` là tài khoản Mặc định, không lưu trong `accounts`.
  - `pub fn load(store: &Store) -> AccountsState`, `pub fn save_state(store: &Store, s: &AccountsState) -> Result<(), AppError>`
  - `pub fn dir_of(id: &str) -> Option<PathBuf>` (`<app data>/accounts/<id>`, `None` cho `default`), `pub fn init(root: PathBuf)`
  - `secrets::set(account: &str, key: &str, value: &str) -> Result<(), AppError>`, `secrets::get(account, key) -> Result<Option<String>, AppError>`, `secrets::delete_all(account, keys: &[String])`. Service Keychain: `tg-studio`, account: `<accountId>/<key>`. Trong test dùng bộ nhớ (`cfg(test)` thay backend bằng `HashMap` tĩnh).
  - Lệnh Tauri: `list_accounts() -> AccountsState`, `save_account(account: Account, secrets: BTreeMap<String,String>) -> Account`, `delete_account(id: String)`, `set_active_account(agent: AgentKind, id: String)`, `reveal_account_secret(id: String, key: String) -> String`.
  - Mã lỗi: `accounts.notFound`, `accounts.keychainFailed`, `accounts.invalidName`, `accounts.dirFailed`.

- [ ] **Step 1: Test** `state_round_trips_without_secret_values`: lưu tài khoản có một mục `secret` kèm giá trị qua `save_account_in(store, acc, secrets)`; `load` trả mục đó với `value == None`, `secrets::get` trả giá trị; bảng `settings` không chứa chuỗi bí mật.
- [ ] **Step 2: Test** `delete_removes_dir_and_secrets_and_active`: xoá tài khoản đang active → `active[agent]` về `"default"`, thư mục `dir_of(id)` mất, `secrets::get` trả `None`.
- [ ] **Step 3: Test** `blocked_keys_are_dropped_on_save`: mục `NODE_OPTIONS`, `permissions.defaultMode` bị bỏ khi lưu (Rust kiểm lại danh sách chặn trong Global Constraints, `pub fn blocked(key: &str) -> Option<&'static str>` trả mã lý do `process`|`permissions`|`config`).
- [ ] **Step 4: Run** `(cd src-tauri && cargo test accounts)` → FAIL.
- [ ] **Step 5: Implement** theo Interfaces; `save_account` tạo thư mục 0700 khi tài khoản mới; tên rỗng hoặc > 40 ký tự → `accounts.invalidName`.
- [ ] **Step 6: Run** lại → PASS; thêm khoá `err.accounts.*` vào `src/app/i18n/{vi,en}/errors-system.ts`.
- [ ] **Step 7: Commit** `feat(accounts): lưu tài khoản, bí mật trong Keychain`.

### Task 2: Dựng môi trường khi spawn và gắn vào mọi chỗ chạy agent

**Files:**
- Create: `src-tauri/src/accounts/launch.rs`
- Modify: `src-tauri/src/tasks/mod.rs` (`TaskRequest.account: Option<String>`, `spawn_adapter`, `native_launch`), `src-tauri/src/tasks/headless.rs` (`start_agent` nhận `account`), `src-tauri/src/tasks/warm.rs` (`WarmKey.account: String`), `src-tauri/src/agents/options.rs` (dò model/lệnh theo tài khoản), `src-tauri/src/usage/claude.rs` (`/usage` theo tài khoản), `src-tauri/src/usage/mod.rs` (`latest_codex_limits` đọc `<CODEX_HOME>/sessions`), `src-tauri/src/acp/claude_conn.rs` (`session_saved` theo thư mục), `src-tauri/src/store/schema.rs` (v12: `ALTER TABLE runs ADD COLUMN account_id TEXT`), `src-tauri/src/store/runs.rs`, `src/app/core/protocol.ts` (`StoredRun.accountId?`)
- Test: `accounts/launch.rs`, `tasks/tests.rs`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `pub struct Launch { pub env: Vec<(String, String)>, pub settings: Option<SettingsFile>, pub config_dir: Option<PathBuf> }`
  - `pub struct SettingsFile` (như `mcp::ConfigFile`: 0600, `create_new`, xoá khi drop, `arg()`)
  - `pub fn launch(agent: AgentKind, account: &str, proxy: &ProxyEnv) -> Result<Launch, AppError>`: `default` → không `env`, không `settings`, `config_dir None` (chỉ thêm proxy nếu bật). Claude tài khoản khác: `CLAUDE_CONFIG_DIR=<dir>`; mục `Env`/`Settings` + bí mật + cc-gateway (`ANTHROPIC_BASE_URL`, `ANTHROPIC_CUSTOM_HEADERS: X-Proxy-Token: <token>`) đi vào **tệp `--settings`** (`{"env":{…}, <khoá settings>…}`); `ApiKey` thêm `ANTHROPIC_API_KEY`; `Gateway` cần `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN`. Codex tài khoản khác: `CODEX_HOME=<dir>`; mục `Env` thành biến môi trường; `ApiKey` lưu bằng `codex login --with-api-key` lúc tạo (Task 4), không đặt biến.
  - `pub fn apply(cmd: &mut tokio::process::Command, launch: &Launch)` và bản `std` tương ứng; với Claude, nơi dựng tham số chèn `--settings <file>` trước `--mcp-config` (cờ nhận nhiều giá trị phải đứng cuối).
  - `AgentKind::native_args(…, settings: Option<&Path>)` thêm tham số.
- Quy tắc: tài khoản không còn → dùng `default` và ghi chú lõi `accounts.fallbackDefault` lên run (qua `TaskSession::note`).

- [ ] **Step 1: Test** `launch_default_sets_nothing`: `launch(Claude, "default", &ProxyEnv::off())` → `env` rỗng, `settings None`.
- [ ] **Step 2: Test** `launch_account_uses_own_dir`: tài khoản Subscription bật cc-gateway → `env` có `CLAUDE_CONFIG_DIR=<dir_of(id)>`; tệp settings đọc ra có `env.ANTHROPIC_BASE_URL` và `env.ANTHROPIC_CUSTOM_HEADERS == "X-Proxy-Token: tok"`; quyền tệp `0o600` (unix); token không xuất hiện trong `env` của tiến trình.
- [ ] **Step 3: Test** `launch_gateway_puts_token_in_settings_file`: Gateway → settings có `ANTHROPIC_AUTH_TOKEN`, không có `ANTHROPIC_API_KEY`.
- [ ] **Step 4: Test** `launch_unknown_account_falls_back_to_default`.
- [ ] **Step 5: Test** `native_args_put_settings_before_mcp_config` trong `agents/adapters.rs`.
- [ ] **Step 6: Test** `resume_uses_run_account_dir`: `claude_conn::session_saved_in(dir_of(id), sid)` được dùng khi run có `account_id`; run lưu và đọc lại `account_id` (schema v12).
- [ ] **Step 7: Test** `warm_key_differs_by_account` trong `tasks/warm.rs`.
- [ ] **Step 8: Run** `(cd src-tauri && cargo test)` → các test mới FAIL.
- [ ] **Step 9: Implement**; `start_task`/`start_agent`/`warm_task`/`agent_options`/`agent_commands`/`claude_usage` nhận `account: Option<String>` (None = tài khoản active của agent).
- [ ] **Step 10: Run** `(cd src-tauri && cargo test)` → PASS (gồm `native_args_always_pin_mode_and_host`).
- [ ] **Step 11: Commit** `feat(accounts): chạy agent theo tài khoản`.

### Task 3: Proxy mạng

**Files:**
- Create: `src-tauri/src/system/proxy.rs`
- Modify: `src-tauri/src/lib.rs`, `src-tauri/src/accounts/launch.rs` (dùng `ProxyEnv`)
- Test: trong `proxy.rs`

**Interfaces:**
- Produces:
  - `pub struct ProxySettings { mode: ProxyMode, url: String, username: String, no_proxy: String, agents: Vec<AgentKind> }`, `pub enum ProxyMode { Off, System, Manual }`; mật khẩu là bí mật `proxy/password` (dùng `secrets` với account `proxy`).
  - `pub struct ProxyEnv` với `pub fn for_agent(&self, agent) -> Vec<(String,String)>`: `Manual` → `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY` (nếu `socks5://`), `NO_PROXY` = chuỗi người dùng + `localhost,127.0.0.1,::1` (không trùng); mật khẩu chèn vào URL đã percent-encode. `System` → đọc `scutil --proxy` (macOS) một lần mỗi lần spawn; nơi khác coi như `Off`. `Off` → rỗng.
  - Lệnh: `get_proxy() -> ProxySettings`, `save_proxy(settings, password: Option<String>)`, `test_connection(agent: AgentKind, account: Option<String>) -> ConnTest { ok: bool, status: Option<u16>, ms: u64, detail: String }`: chạy `curl -sS -o /dev/null -w "%{http_code} %{time_total}" --max-time 10` tới `ANTHROPIC_BASE_URL` (hoặc `https://api.anthropic.com`) / `https://api.openai.com` / `/v1/models` của gateway, qua đúng proxy và header; không gửi prompt. Proxy trả 407 → `detail` "proxy đòi đăng nhập".
  - `ProxyEnv::off() -> ProxyEnv`, `proxy::current(store) -> ProxyEnv` (đọc thiết lập + mật khẩu một lần cho mỗi spawn).
  - `gateway_models(url: String, key: Option<String>, account: Option<String>) -> Vec<GatewayModel { id: String, route: String }>`: `curl` tới `<url>/v1/models` với `Authorization: Bearer` (key mới nhập, hoặc bí mật `ANTHROPIC_AUTH_TOKEN` của tài khoản), qua proxy; `route` theo tiền tố `anthropic/` → `anthropic`, `openrouter/` → `openrouter`, `deploy/` → `deploy`, còn lại `kiro`. Key đi qua tệp cấu hình curl 0600 (`-K`), không lên dòng lệnh.
  - Mã lỗi: `proxy.invalidUrl`, `proxy.testFailed`, `proxy.gatewayFailed`.

- [ ] **Step 1: Test** `proxy_env_keeps_localhost_direct`, `gateway_models_are_grouped_by_prefix` (JSON mẫu `{"data":[{"id":"claude-sonnet-4.5"},{"id":"anthropic/claude-opus-5-5"},{"id":"openrouter/deepseek/x"}]}`), `proxy_password_is_encoded_in_url` (`p@ss:1` → `p%40ss%3A1`), `proxy_only_for_chosen_agents`, `socks_sets_all_proxy`, `scutil_output_is_parsed` (mẫu có `HTTPSEnable : 1`, `HTTPSProxy : 10.0.0.5`, `HTTPSPort : 8080`, `ExceptionsList`).
- [ ] **Step 2: Run** `cargo test proxy` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(proxy): proxy mạng tuỳ chọn cho agent`.

### Task 4: Đăng nhập và thông tin tài khoản

**Files:**
- Create: `src-tauri/src/accounts/login.rs`
- Modify: `src-tauri/src/system/terminal.rs` (mở terminal với `env` thêm và lệnh đầu), `src-tauri/src/lib.rs`
- Test: trong `login.rs`

**Interfaces:**
- Produces:
  - `pub struct AccountInfo { logged_in: bool, email: Option<String>, plan: Option<String>, method: Option<String> }`
  - `account_info(id: String) -> AccountInfo`: Claude chạy `claude auth status --json` với `CLAUDE_CONFIG_DIR`, lấy `loggedIn`, `email`, `subscriptionType`/`planTier`, `authMethod`; Codex đọc `<CODEX_HOME>/auth.json`: `OPENAI_API_KEY` có → method `apiKey`; `tokens.id_token` → giải mã payload JWT (base64url, không kiểm chữ ký) lấy `email` và `https://api.openai.com/auth.chatgpt_plan_type`. Kết quả cache trong bộ nhớ 60 s.
  - `start_login(id: String) -> TerminalInfo`: mở terminal key `login:<id>` trong thư mục tạm, env của tài khoản, chạy `claude auth login --claudeai` (Subscription) hoặc `codex login` rồi thoát.
  - `codex_api_login(id: String, key: String)`: `codex login --with-api-key` với key qua stdin, `CODEX_HOME` của tài khoản; key không lưu trong Keychain (Codex tự giữ trong `auth.json` 0600).
  - `import_claude_settings() -> String`: đọc `~/.claude/settings.json` (chỉ trả khối `env` và các khoá không bị chặn) để UI dán vào ô JSON.

- [ ] **Step 1: Test** `claude_status_json_is_read` (chuỗi mẫu có các trường như mục "Đã kiểm chứng"), `codex_auth_json_reads_email_and_plan` (id_token tự tạo `header.payload.sig` với payload base64url), `codex_api_key_auth_has_no_email`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(accounts): đăng nhập trong terminal và đọc thông tin tài khoản`.

### Task 5: UI nền (protocol, backend, `AccountsService`, phân tích dán)

**Files:**
- Create: `src/app/services/agents/accounts.service.ts` (+ spec), `src/app/shared/utils/config-paste.ts` (+ spec)
- Modify: `src/app/core/protocol.ts`, `src/app/core/backend.ts` (abstract + Tauri), `src/app/core/mock/mock-backend.ts`, `src/app/services/runs/runs.service.ts` (gửi `account` của agent khi `start`/`warm`; lưu `Run.accountId` từ event `started`/lịch sử), `src/app/services/agents/agents.service.ts` (cache model/lệnh theo `agent+account`)

**Interfaces:**
- Consumes: kiểu ở Task 1, 3, 4 (đổi sang camelCase trong `protocol.ts`).
- Produces:
  - `parseConfigPaste(text: string): { items: PastedItem[]; error?: { line: number; message: I18nKey } }`, `PastedItem = { key: string; value: string; target: 'env' | 'settings'; secret: boolean; skipped?: 'process' | 'permissions' | 'config' }`. Nhận: JSON có `env` (mỗi khoá → `env`) và khoá khác ở gốc (→ `settings`, lồng thì nối bằng `.`), JSON phẳng (→ `env`), `.env` (`KEY=value`, `export KEY=…`, bỏ dòng `#`, bỏ nháy bao ngoài). Giá trị không phải chuỗi → `JSON.stringify`. `secret` khi tên khớp `/(KEY|TOKEN|SECRET|PASSWORD)/i` hoặc giá trị khớp `/(secret|token|api[-_]?key|password)\s*[:=]/i`.
  - `AccountsService`: `state: Signal<AccountsState>`, `of(agent): Account[]` (gồm Mặc định đứng đầu), `active(agent): string`, `use(agent, id)`, `save(acc, secrets)`, `remove(id)`, `info: Signal<Record<string, AccountInfo>>`, `refreshInfo(id)`, `label(agent, id): string`.
- Mock: 2 tài khoản Claude (Công việc bật cc-gateway, tg-gateway), 1 tài khoản Codex, dữ liệu như mockup.

- [ ] **Step 1: Test** `config-paste.spec.ts`: dán khối mẫu của mockup 2b → 9 mục, `ANTHROPIC_AUTH_TOKEN` và `ANTHROPIC_CUSTOM_HEADERS` là `secret`, `NODE_OPTIONS` `skipped: 'process'`, `permissions.defaultMode` `skipped: 'permissions'`, `model` có `target: 'settings'`; `.env` có `export`, nháy, chú thích; JSON hỏng → `error.line` đúng dòng; `{"API_TIMEOUT_MS": 600000}` → value `"600000"`.
- [ ] **Step 2: Test** `accounts.service.spec.ts`: `of('claude')[0].id === 'default'`; `use` gọi backend và đổi `active`; xoá tài khoản active → về `default`.
- [ ] **Step 3: Test** trong `runs.service.spec.ts`: `start` gửi `account` = tài khoản active; run nối lại gửi `account` của chính run.
- [ ] **Step 4: Run** `npm test -- --watch=false` → FAIL. **Step 5: Implement.** **Step 6: Run** → PASS.
- [ ] **Step 7: Commit** `feat(accounts): service, backend và phân tích cấu hình dán`.

### Task 6: Cài đặt › Tài khoản (danh sách, thêm, sửa)

**Files:**
- Create: `src/app/features/settings/accounts/accounts-panel.ts`, `account-dialog.ts`, `config-table.ts` (+ spec cho panel và dialog), `src/app/i18n/{vi,en}/accounts.ts` (đăng ký trong `index.ts` của mỗi thứ tiếng)
- Modify: `src/app/features/settings/settings.ts` (tab `accounts` sau `agents`), `src/app/services/app/ui.service.ts` (`SettingsTab`), `src/styles.scss` (khối `ac-` cuối tệp)

**Interfaces:**
- Consumes: Task 5.
- Hành vi theo mockup 1, 2, 2b: nhóm theo agent (Claude, Codex; Kiro/Gemini một dòng "chỉ dùng tài khoản mặc định"), hàng tài khoản (tên, email · gói từ `info`, thanh hạn mức 5 giờ/tuần của tài khoản đó, nút Dùng, menu ⋯: Đổi tên, Sửa cấu hình, Đăng nhập lại, Xoá), công tắc **Đi qua cc-gateway** trên tài khoản Subscription của Claude (URL + token + Kiểm tra). Dòng cảnh báo khi Mặc định của Claude có `ANTHROPIC_BASE_URL` trong `~/.claude/settings.json` (lõi trả trong `list_accounts` trường `defaultGateway: Option<String>`). Hộp thêm: chọn loại (Gói / API key / Gateway; Codex: Gói / API key), Gói → `start_login` và terminal nhúng (`tg-terminal-view` có sẵn), chờ `account_info.loggedIn`; Gateway → Biểu mẫu (URL, key, model mặc định, model nhẹ: đọc từ `/v1/models` qua lệnh `gateway_models(url, key)` của Task 3) hoặc **Dán JSON** (`config-table` hiện bảng từ `parseConfigPaste`, ổ khoá đổi `secret`, Hiện gọi `reveal_account_secret`, tóm tắt "N mục · x vào Keychain · y bỏ qua", nút "Lưu N mục").
- Xoá tài khoản có xác nhận trong hộp (không dùng `confirm()`).

- [ ] **Step 1: Test** panel: render nhóm Claude với 3 hàng (Mặc định + 2 mock), bấm Dùng gọi `AccountsService.use`.
- [ ] **Step 2: Test** dialog: chế độ Dán JSON với khối mẫu → nút "Lưu 7 mục", `save` nhận `secrets` có `ANTHROPIC_AUTH_TOKEN` và `items` không chứa giá trị của nó.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement.** **Step 5: Run** `npm test -- --watch=false` và `npm run check:i18n` → PASS.
- [ ] **Step 6: Commit** `feat(accounts): tab Tài khoản và hộp thêm tài khoản`.

### Task 7: Chuyển nhanh trong chat, nhãn tài khoản, model theo gateway

**Files:**
- Modify: `src/app/features/chat/composer/agent-menu.ts`, `src/app/features/chat/chat.state.ts`, `src/app/features/chat/conversation/` (đầu câu trả lời: chip tài khoản khi khác Mặc định), `src-tauri/src/agents/options.rs` (model của tài khoản Gateway: lấy từ `gateway_models`, gom theo tiền tố `anthropic/`, `openrouter/`, `deploy/`, còn lại là Kiro)
- Test: `agent-menu` spec (hoặc `composer.spec.ts`)

**Interfaces:**
- `ChatState.pickAccount(agent, id)`: đổi active; nếu cuộc trò chuyện đang mở có run của agent đó thì tin tiếp mở phiên mới với `recapOf` (dùng đường đổi agent/quyền sẵn có).
- `AgentOptions` thêm `group?: string` cho từng lựa chọn model; ô chọn model hiện tiêu đề nhóm khi có.

- [ ] **Step 1: Test** menu: có phần "Tài khoản Claude Code" với các tài khoản, chọn tài khoản khác gọi `pickAccount`; tài khoản Gateway hiện model chia nhóm.
- [ ] **Step 2: Test** Rust `gateway_options_carry_route_group` trong `agents/options.rs`: model của tài khoản Gateway có `group` = route.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement.** **Step 5: Run** → PASS.
- [ ] **Step 6: Commit** `feat(accounts): chọn tài khoản trong khung chat`.

### Task 8: Cài đặt › Mạng

**Files:**
- Create: `src/app/features/settings/network-settings.ts` (+ spec), `src/app/i18n/{vi,en}/network.ts`
- Modify: `settings.ts` (tab `network` sau `connections`), backend/mock/protocol (`getProxy`, `saveProxy`, `testConnection`), `styles.scss` (khối `nw-`)

- [ ] **Step 1: Test** spec: mặc định `Không dùng`, ô địa chỉ bị vô hiệu; chọn Thủ công, nhập URL, Lưu gọi `saveProxy` với mật khẩu riêng; Kiểm tra kết nối hiện `182 ms` / lỗi 407 theo kết quả mock.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** theo mockup 5. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(proxy): tab Mạng`.

### Task 9: Hoàn thiện

**Files:** `CLAUDE.md` (mục **Tài khoản và gateway**, **Proxy**), `docs/ARCHITECTURE.md` (Ranh giới an toàn: bí mật tài khoản), `docs/user-guide.md`, `docs/02-roadmap.md` (phần ngoài phạm vi), `CHANGELOG.md`, `system/diagnostics.rs` (gói Chẩn đoán: danh sách tài khoản không kèm bí mật, proxy có URL đã che mật khẩu)

- [ ] **Step 1: Test** `diagnostics_hide_account_secrets_and_proxy_password`.
- [ ] **Step 2: Run** đủ bộ: `npm run build`, `npm test -- --watch=false`, `npm run check:i18n`, `(cd src-tauri && cargo test)`.
- [ ] **Step 3: Chạy app giả lập** và chụp lại các màn so với mockup.
- [ ] **Step 4: Commit** `docs: tài khoản, gateway và proxy`.
