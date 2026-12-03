# Bộ board thiết kế v2

Xuất từ canvas "TG Studio · Design system v2" (artifact riêng tư của chủ repo trên claude.ai). Đây là **tham chiếu**, không phải code của app: không import, không build. Quy tắc đã chốt nằm ở `docs/06-design-system.md`; kế hoạch làm ở `docs/superpowers/plans/2026-12-03-design-v2.md`.

## Đọc một board

Mỗi `boards/<Tên>.dc.html` là một khung thiết kế:

- `<helmet>`: font và CSS của board.
- Phần thân: HTML với `<sc-for list="{{…}}" as="x">`, `<sc-if value="{{…}}">`, `{{x.y}}` và `<dc-import name="Sidebar" …>` (ghép board khác, ví dụ `Sidebar`, `TopBar`).
- `<script data-dc-script>`: `class Component extends DCLogic { renderVals() { return {…} } }` chứa dữ liệu mẫu cho các vòng lặp. Đọc phần này để biết số liệu, nhãn và biến thể.
- `canvas.json`: vị trí, kích thước, trang của từng board.
- `boards/mascot/`: ảnh Tegi mà board dùng (bản dùng trong app ở `public/mascot/tegi/`).
- Logo agent trong board trỏ tới `/_blob/…` của canvas, không có trong repo; trong app dùng `public/agents/*.svg`.

Mở trực tiếp trong trình duyệt sẽ thấy khung tĩnh với `{{…}}` chưa thay. Để xem đúng, mở canvas trên claude.ai, hoặc đọc mã và đối chiếu `renderVals()`.

## Danh sách board

### Foundations

| Board | Tệp |
|---|---|
| Foundations · color, type, space | `Main.dc.html` |
| Components | `Components.dc.html` |
| Shell · Sidebar | `Sidebar.dc.html` |
| Shell · Top bar with view switch | `TopBar.dc.html` |

### Mascot & motion

| Board | Tệp |
|---|---|
| Mascot · Tegi | `Mascot.dc.html` |
| Motion · tokens & live patterns | `Motion.dc.html` |
| Mascot in context | `MascotInContext.dc.html` |

### Screens

| Board | Tệp |
|---|---|
| Chat · session in progress | `Chat.dc.html` |
| Code · project files | `Code.dc.html` |
| Agents · board | `Agents.dc.html` |
| New chat · empty state | `NewChat.dc.html` |
| Code · review changes | `Review.dc.html` |
| Sub-agent window (modal) | `AgentWindow.dc.html` |
| Code · terminal & log | `Terminal.dc.html` |
| Usage & cost | `Usage.dc.html` |
| Settings · Agents tab | `Settings.dc.html` |
| Chat · dark theme | `ChatDark.dc.html` |
| Compare · parallel agents | `Compare.dc.html` |
| Pipeline · plan → build → review | `Pipeline.dc.html` |
| First run · detect agents | `Onboarding.dc.html` |
| Project settings · hooks & checks | `ProjectSettings.dc.html` |
| Chat · resume & hand off | `ResumeChat.dc.html` |
| Chat · read-only → do it now | `AskOnly.dc.html` |
| Proxies · add gateway from env | `AddAccountScreen.dc.html` |
| Chat · waiting for the first token (Tegi) | `ChatWaiting.dc.html` |
| Running sessions · see and close CLIs | `Sessions.dc.html` |

### Settings & connections

| Board | Tệp |
|---|---|
| Connections · MCP servers | `Connections.dc.html` |
| Connections · Skills | `Skills.dc.html` |
| Settings · Accounts | `SettingsAccounts.dc.html` |
| Settings · Network & proxy | `SettingsNetwork.dc.html` |
| Settings · Budget & pricing | `SettingsBudget.dc.html` |
| Settings · General & appearance | `SettingsGeneral.dc.html` |
| Settings · Diagnostics | `SettingsDiagnostics.dc.html` |
| Settings · About & updates | `SettingsAbout.dc.html` |
| Settings · Proxies & gateways | `SettingsProxies.dc.html` |

### Dialogs, menus & states

| Board | Tệp |
|---|---|
| Quick open · ⌘P | `QuickOpen.dc.html` |
| Search · ⌘K | `Search.dc.html` |
| Composer · / commands & skills | `SlashCommands.dc.html` |
| Composer · model, permission, workspace | `ComposerMenus.dc.html` |
| Dialog · add account | `AddAccount.dc.html` |
| Dialog · delete & discard | `ConfirmDelete.dc.html` |
| Git · branch, stash, push | `GitMenus.dc.html` |
| Approval · file edit & MCP tool | `ApprovalEdit.dc.html` |
| Toasts & notices | `Notices.dc.html` |
| Empty, loading & error states | `States.dc.html` |
| Popovers · context & performance | `ContextPerf.dc.html` |
| Quick switch · account & proxy | `QuickSwitch.dc.html` |

### Flows & inventory

| Board | Tệp |
|---|---|
| Core workflows | `Flows.dc.html` |
| Screen inventory | `Inventory.dc.html` |
