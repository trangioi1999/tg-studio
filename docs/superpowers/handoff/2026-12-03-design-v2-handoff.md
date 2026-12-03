# Handoff · Design v2 (2026-12-03)

Kế hoạch: `docs/superpowers/plans/2026-12-03-design-v2.md`. Board: `docs/design/boards/*.dc.html`. Luật: skill `tg-design`, `docs/06-design-system.md`.

Yêu cầu của chủ repo, vẫn áp dụng:
- UI phải **giống board 100 %** (số đo, nhãn, thứ tự). Chỗ nào app thật không có dữ liệu cho board thì giữ hành vi thật, ghi lại trong plan/`06` và trong commit message.
- Xong đợt nào thì push đợt đó lên nhánh của phiên và `main` (ví dụ `git push origin HEAD:claude/vigilant-shannon-1kotbi && git push origin HEAD:main`).
- Commit message viết bằng tiếng Anh. Theme dùng chung (`src/theme/`, `_palette.scss` là nơi duy nhất có hex).

## Tiến độ (ước lượng ~86 % của kế hoạch)

Đã xong và đã push: Đợt 0, T1.1, T1.3, T2.2, phần lớn T3.1, T3.2 bước 1–2, T3.3, và các tab của T3.4:
- Agent, Chung, Tài khoản, Proxy, Mạng, Ngân sách và giá.
- Chẩn đoán (`acb38c1`).
- Giới thiệu (`f8c14de`).
- Kết nối (MCP + Skills).
- QuickSwitch (board `QuickSwitch`).
- Hộp thêm tài khoản (board `AddAccount`).
- Hộp Thêm proxy › Gateway (board `AddAccountScreen`). **T3.4 xong.**
- T3.5 Chat, ChatDark, AskOnly, ResumeChat, Compare, Pipeline, AgentWindow, Review (lệch board ở `06` §6.4–6.10). **T3.5 xong.**
- T4.1: QuickOpen + Search (`b400781`), ConfirmDelete (`cd0554c`), GitMenus (thẻ PR, `d7f0837`), ApprovalEdit (`f2b9da9`). Lệch board ở `06` §6.11.

## Đã xong: T3.4 tab Kết nối (board `Connections`, `Skills`)

Lõi (`enabled`/`projects`/`tested`, Keychain, `test_mcp_server`, `import_skill_folder`) và UI (CSS `cn-`) đã push. Lệch board ghi ở `docs/06-design-system.md` §6.3 và plan T3.4 phần 9. Mock có sẵn 4 server mẫu của board (github, figma, postgres-local, playwright) để chụp màn hình.

## Việc còn lại

- **Đợt 4:**
  - T4.1 lớp phủ: **Notices** (việc tiếp theo, chưa sửa dòng nào). Board `Notices` có ba loại:
    - toast góc dưới phải, 5 s, viền trái 3 px màu trạng thái, logo agent 18, tiêu đề 13 + dòng phụ 12, link hành động: "Claude finished · Review", "Codex merged back · Open", "Check failed · Log", "copied · Undo".
    - banner đầu chat (dấu chấm 8 px + chữ đậm + nút/link) cho bản cập nhật sẵn sàng (accent), 80 % ngân sách (`--wait`), chạm hạn mức (`--fail`).
    - thông báo hệ điều hành (head Tegi 30 px).
  - Hiện trạng: `layout/notices.ts` chỉ hiện chuỗi cảnh báo ngân sách (`BudgetService.notices`, `string[]`) nổi góc dưới phải, CSS `.notices`/`.notice` (~`styles.scss:599`). Toast khác chỉ có `conn-toast` ở `features/connections/integrations.ts` và `chat-notice` ở `features/chat/agent-panel.ts`.
  - Hướng làm gợi ý: (1) đổi cảnh báo ngân sách thành banner `--wait` có link "Budget" (`ui.openSettings('budget')` hoặc tên tab đúng trong `SETTINGS_ORDER`); (2) tách một `NoticesService` ở `services/app/` giữ toast có `tone`/`agent`/`action`, tự ẩn sau 5 s, rồi phát toast khi run xong (`turn_end` của run không đang được xem), khi `delegate_done` gộp về, khi `CheckService` báo lỗi; (3) ghi lệch board vào `06` §6.11.
  - T4.2 mẫu chuyển động.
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
- **Hộp xác nhận chung:** hành động phá huỷ gọi `ConfirmService.ask({ icon, title, desc, items, note, cta, run }, nút_mở)`; `run` ném lỗi thì hộp giữ nguyên và hiện lỗi. Đừng làm lại xác nhận nội tuyến.
- **Mock để chụp màn hình:** yêu cầu có "chia/giao" thì Claude giao việc cho Codex (mở cửa sổ agent con bằng `.dlg-toggle` rồi Expand); "edit a file"/"sửa tệp" thì thẻ duyệt sửa tệp; "mcp" thì thẻ duyệt tool MCP. Script Playwright mẫu ở thư mục scratchpad của phiên cũ không còn; mẫu: mở `http://localhost:4311/` (bản `dist/` qua `python3 -m http.server`), đặt `localStorage tg.theme`/`tg.lang`, bấm "Open a project folder…", chọn quyền ở `tg-perm-menu`, gõ vào `textarea`, Enter.
- **Cảnh báo có sẵn:** lỗi `IDLE_LIMIT` never used ở `tasks/mod.rs` và cảnh báo bundle > 1 MB đều có từ trước, không phải do đợt này gây ra.
