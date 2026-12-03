# Handoff · Design v2 (2026-12-03)

Kế hoạch: `docs/superpowers/plans/2026-12-03-design-v2.md`. Board: `docs/design/boards/*.dc.html`. Luật: skill `tg-design`, `docs/06-design-system.md`.

Yêu cầu của chủ repo, vẫn áp dụng:
- UI phải **giống board 100 %** (số đo, nhãn, thứ tự). Chỗ nào app thật không có dữ liệu cho board thì giữ hành vi thật, ghi lại trong plan/`06` và trong commit message.
- Xong đợt nào thì push đợt đó lên **cả** `claude/lucid-planck-ss6ds4` và `main`: `git push origin HEAD:claude/lucid-planck-ss6ds4 && git push origin HEAD:main`.
- Commit message viết bằng tiếng Anh. Theme dùng chung (`src/theme/`, `_palette.scss` là nơi duy nhất có hex).

## Tiến độ (ước lượng ~60 % của kế hoạch)

Đã xong và đã push: Đợt 0, T1.1, T1.3, T2.2, phần lớn T3.1, T3.2 bước 1–2, T3.3, và các tab của T3.4:
- Agent, Chung, Tài khoản, Proxy, Mạng, Ngân sách và giá.
- Chẩn đoán (`acb38c1`).
- Giới thiệu (`f8c14de`).

## Đang dở: T3.4 tab Kết nối (board `Connections`, `Skills`)

**Lõi đã làm, có test, đã commit cùng file này:**
- `McpServer` có thêm ba trường:
  - `enabled` (serde mặc định true).
  - `projects` (rỗng nghĩa là mọi dự án).
  - `tested: Option<McpTest {ok, tools, error, at}>`.
- `McpServer::applies(dir)`. `mcp::load_for(store, dir)` lọc server tắt và server thuộc dự án khác.
- `tasks::warm::user_servers(store, dir)`, `start_task`, `warm_task`, `start_agent` (headless) đều dùng phạm vi này.
- Giá trị env và header nằm trong Keychain, không nằm trong SQLite:
  - Keychain account `mcp`, key `<id>/env:<name>` hoặc `<id>/header:<name>`.
  - Ghi bằng `stash`, đọc bằng `reveal`.
  - `list_mcp_servers` chuyển các bản ghi cũ còn giá trị trần sang Keychain.
  - Xoá server thì xoá luôn các khoá của nó.
- Lệnh mới `test_mcp_server(id)` (`integrations/mcp_probe.rs`):
  - stdio: `initialize`, rồi `notifications/initialized`, rồi `tools/list` (có phân trang).
  - http: streamable HTTP qua `curl -i`; header và body nằm trong tệp `-K` 0600; đọc được cả JSON lẫn SSE.
  - Thời hạn 45 s.
  - Kết quả lưu vào `tested`. Khi sửa server, `tested` được giữ nếu cách kết nối không đổi.
- Lỗi mới `integrations.mcpNotFound` (vi và en).

**UI đã làm:**
- `protocol.ts` (`McpServer.enabled/projects/tested`, `McpTest`).
- `AgentBackend.testMcpServer` (Tauri và Mock; Mock cho lỗi khi tên có `postgres` hoặc `missing`).
- `EMPTY` trong `integrations.state.ts`.

**UI còn phải làm (theo board):**
1. **Đầu trang Kết nối:**
   - Segmented `MCP servers · N | Skills · N`: nền `--hover`, padding 3, bo 9; tab chọn nền `--raised`, chữ 600.
   - Bên phải nút tối "+ Add server", hoặc ở tab Skills là "Import folder" + "+ New skill".
2. **MCP (lưới 1.5fr / 1fr):**
   - **Danh sách bên trái:**
     - Mỗi hàng: ô chữ tắt 34 px bo 9, tên 14 px, mô tả mono 11.5 (`stdio · npx server-github · 26 tools`; khi lỗi thì là câu lỗi), pill trạng thái, công tắc 36×20.
     - Pill: `Always on` cho tg-bridge, `Connected` (done), `Error` (fail), `Off`, `Not tested`.
     - Hàng đang chọn có nền `--accent-soft`.
     - tg-bridge là hàng đầu, mô tả "built in · delegate, wait, handoff"; công tắc của nó là `setBridge`.
   - **Thẻ chi tiết bên phải**, theo thứ tự:
     - Command (hộp mono).
     - Secrets: tên biến, kèm "stored in Keychain".
     - Available to: chip agent bật/tắt bằng `toggle`.
     - Scope: "All projects", hoặc tên dự án trong `projects`.
     - Tools · N, nối bằng `·`.
     - Nút Test connection (`testMcpServer`), Edit (`edit`), Remove (màu fail).
   - Thêm `IntegrationsState.selected`, `test(s)`, `setEnabled(s, on)` (lưu bằng `saveMcpServer`).
   - Editor (`mcp-editor.ts`) cần ô Phạm vi: mọi dự án, hoặc dự án đang mở (`workspace.repo().root`).
3. **Skills:**
   - Hàng chip agent (logo 16 + tên + số, chip chọn viền accent), bên phải ô "Filter skills" (min 220 px).
   - Nhóm: nhãn CAPS + đường dẫn mono 11.5, rồi lưới 3 cột thẻ: `/tên` mono 13 + tag `project` / `user` / `plugin`, mô tả 12.5.
   - Dữ liệu đã có sẵn: `skillGroups`, `skillAgents`, `seenCount`.
   - Hành vi thật cần giữ (ghi vào plan là lệch board):
     - Thư viện: thêm một chip "Library" sau các agent.
     - Cài, cập nhật, "Vào thư viện": nút nhỏ trong thẻ.
     - "Skill chưa có" (`notListed`).
   - "Import folder": `pickFolder()`, rồi lệnh Rust mới đọc `<thư mục>/SKILL.md` và `save_in(library)`. Có thể dùng lại `front_matter`; lỗi đi qua `app_err!`.
4. **Hoàn tất:**
   - CSS tiền tố `cn-` trong `styles.scss`.
   - Sửa `integrations.spec.ts`.
   - Chạy `npx ng build`, `npx ng test --watch=false`, `npm run check:i18n`, `(cd src-tauri && cargo test)`.
   - Chụp màn hình cả `bisque` và `kiln`. Script mẫu ở scratchpad cũ: mở `dist/tg-studio/browser` bằng `python3 -m http.server 4311`, đặt `localStorage` `tg.theme` và `tg.lang=en`, bấm "Settings" rồi tab.
   - Cập nhật `CLAUDE.md` (mục MCP), `docs/user-guide.md` §10 và plan T3.4 (phần 9).

## Việc còn lại sau Kết nối

- **T3.4:**
  - Hộp thêm tài khoản (board `AddAccount*`).
  - QuickSwitch (board `QuickSwitch`; dùng `ProxiesService.routes` cho phần proxy).
- **T3.5** (mỗi màn một commit): Chat, ChatDark, AskOnly, ResumeChat, Compare, Pipeline, AgentWindow, Review.
- **Đợt 4:**
  - T4.1 lớp phủ: QuickOpen, Search, ConfirmDelete, GitMenus, ApprovalEdit, Notices.
  - T4.2 mẫu chuyển động.
- **Phần sót của các đợt trước:**
  - T1.2: onboarding, trạng thái trống của tab Thay đổi (love), agent bị dừng (oops).
  - T1.4: cuối dải KPI, icon thông báo hệ điều hành.
  - T2.1: nhãn CAPS và pill trạng thái ở thanh bên.
  - T2.3: menu composer.
  - T3.1: khoảng Hôm nay/14 ngày, bảng gom theo cuộc trò chuyện.
  - T3.2 bước 3: khối lệnh OSC 633, Phóng to, phím tắt.

## Ghi chú kỹ thuật

- **Màu theo board:**

  | Board | Token |
  |---|---|
  | `#ebe6de` | `--line` |
  | `#f1ede6` | `--hover` |
  | `#fff` | `--raised` |
  | `#5e584f` | `--text-2` |
  | `#6e675c` | `--faint` |
  | `#8a5d08` | `--accent-text` |
  | `#fbf1dc` | `--accent-soft` |

  Màu trạng thái dùng `--done`, `--wait`, `--fail` và các biến thể `-bg`.
- **Khung tối trong thẻ** (ví dụ nhật ký dò): thêm class `tg-terminal-scope` rồi dùng token thường.
- **Nút tối của board:** `background: var(--text); color: var(--bg)`, xem `.abt-download`.
- **Chuỗi có `$${`:** Bash có lần chặn heredoc Python chứa chuỗi này. Dùng công cụ Edit thay thế.
- **Cảnh báo có sẵn:** lỗi `IDLE_LIMIT` never used ở `tasks/mod.rs` và cảnh báo bundle > 1 MB đều có từ trước, không phải do đợt này gây ra.
