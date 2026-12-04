# Handoff · Design v2 (2026-12-03)

Kế hoạch: `docs/superpowers/plans/2026-12-03-design-v2.md`. Board: `docs/design/boards/*.dc.html`. Luật: skill `tg-design`, `docs/06-design-system.md`.

Yêu cầu của chủ repo, vẫn áp dụng:
- UI phải **giống board 100 %** (số đo, nhãn, thứ tự). Chỗ nào app thật không có dữ liệu cho board thì giữ hành vi thật, ghi lại trong plan/`06` và trong commit message.
- Xong đợt nào thì push đợt đó lên nhánh của phiên và `main` (ví dụ `git push origin HEAD:claude/vigilant-shannon-1kotbi && git push origin HEAD:main`).
- Commit message viết bằng tiếng Anh, theo Conventional Commits: `type(scope): subject` (ví dụ `feat(notices): …`, `docs(design): …`, `fix(chat): …`), như các commit cũ `feat(settings): …`. Theme dùng chung (`src/theme/`, `_palette.scss` là nơi duy nhất có hex).

## Tiến độ (100 % các task của kế hoạch)

Đã xong và đã push: Đợt 0, T1.1, T1.3, T2.2, T3.1, T3.2 (cả bước 3: khối lệnh OSC 633, Phóng to, phím tắt), T3.3, và các tab của T3.4:
- Agent, Chung, Tài khoản, Proxy, Mạng, Ngân sách và giá.
- Chẩn đoán (`acb38c1`).
- Giới thiệu (`f8c14de`).
- Kết nối (MCP + Skills).
- QuickSwitch (board `QuickSwitch`).
- Hộp thêm tài khoản (board `AddAccount`).
- Hộp Thêm proxy › Gateway (board `AddAccountScreen`). **T3.4 xong.**
- T3.5 Chat, ChatDark, AskOnly, ResumeChat, Compare, Pipeline, AgentWindow, Review (lệch board ở `06` §6.4–6.10). **T3.5 xong.**
- T4.1: QuickOpen + Search (`b400781`), ConfirmDelete (`cd0554c`), GitMenus (thẻ PR, `d7f0837`), ApprovalEdit (`f2b9da9`), Notices (toast + banner). Lệch board ở `06` §6.11. **T4.1 xong.**
- T2.1 thanh bên: nhãn CAPS, hàng cuộc trò chuyện hai dòng theo board `Sidebar` (lệch ghi ở plan T2.1). **T2.1 xong.**
- T2.3 menu composer theo board `ComposerMenus` (lệch ghi ở plan T2.3). **T2.3 xong.**
- T4.2 mẫu chuyển động (board `Motion`, `06` §5). **T4.2 xong, Đợt 4 xong.**
- T3.1: khoảng Today/7/14/Month và thẻ cuộc trò chuyện tốn nhất. **T3.1 xong.**
- T1.2: thẻ trạng thái `tg-empty-state` (love/oops) và màn onboarding lần đầu. **T1.2 xong.** Script Playwright phải đặt `localStorage tg.onboarded = 1` trước khi bấm "Open a project folder…".
- T1.4: cuối dải KPI của Bảng agent (thẻ Tegi khi có run chờ duyệt) và thông báo hệ điều hành (`tauri-plugin-notification`). **T1.4 xong.**

## Đã xong: T3.4 tab Kết nối (board `Connections`, `Skills`)

Lõi (`enabled`/`projects`/`tested`, Keychain, `test_mcp_server`, `import_skill_folder`) và UI (CSS `cn-`) đã push. Lệch board ghi ở `docs/06-design-system.md` §6.3 và plan T3.4 phần 9. Mock có sẵn 4 server mẫu của board (github, figma, postgres-local, playwright) để chụp màn hình.

## Sau kế hoạch: rà lại board Chat (2026-12-04)

- Bảng context (vòng % cạnh ô chat) theo bảng context của Claude Code: Môi trường (tài khoản, dự án, nhánh), Từ lần cập nhật trước, dòng deferred, mục gập có số, Đã thu gọn (`06` §6.12).
- Panel phải: tab **Progress** thay tab Agent (kế hoạch, agent trong cuộc trò chuyện, chip ngữ cảnh, thẻ tệp đã đổi); thẻ **Plan** trong tin của agent; hàng agent con có nút ⤢ và khung terminal 3 dòng khi đang chạy; vệt nền ấm `--glow` của vùng chat (`06` §6.4).
- Mock chụp màn hình: bỏ onboarding bằng `localStorage tg.onboarded = '1'`; theme là `tg.theme` = `light` | `dark`.

## Việc còn lại

- **Đợt 4:** xong.
- **Phần sót của các đợt trước:** hết. Việc tiếp theo (ngoài kế hoạch này): khối lệnh cho PowerShell (OSC 633 qua `prompt`), và chụp lại màn hình so board trên bản Tauri thật.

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
