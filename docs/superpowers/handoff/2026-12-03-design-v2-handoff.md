# Handoff · Design v2 (2026-12-03)

Kế hoạch: `docs/superpowers/plans/2026-12-03-design-v2.md`. Board: `docs/design/boards/*.dc.html`. Luật: skill `tg-design`, `docs/06-design-system.md`.

Yêu cầu của chủ repo, vẫn áp dụng:
- UI phải **giống board 100 %** (số đo, nhãn, thứ tự). Chỗ nào app thật không có dữ liệu cho board thì giữ hành vi thật, ghi lại trong plan/`06` và trong commit message.
- Xong đợt nào thì push đợt đó lên nhánh của phiên và `main` (ví dụ `git push origin HEAD:claude/vigilant-shannon-1kotbi && git push origin HEAD:main`).
- Commit message viết bằng tiếng Anh. Theme dùng chung (`src/theme/`, `_palette.scss` là nơi duy nhất có hex).

## Tiến độ (ước lượng ~65 % của kế hoạch)

Đã xong và đã push: Đợt 0, T1.1, T1.3, T2.2, phần lớn T3.1, T3.2 bước 1–2, T3.3, và các tab của T3.4:
- Agent, Chung, Tài khoản, Proxy, Mạng, Ngân sách và giá.
- Chẩn đoán (`acb38c1`).
- Giới thiệu (`f8c14de`).
- Kết nối (MCP + Skills).
- QuickSwitch (board `QuickSwitch`).
- Hộp thêm tài khoản (board `AddAccount`).

## Đã xong: T3.4 tab Kết nối (board `Connections`, `Skills`)

Lõi (`enabled`/`projects`/`tested`, Keychain, `test_mcp_server`, `import_skill_folder`) và UI (CSS `cn-`) đã push. Lệch board ghi ở `docs/06-design-system.md` §6.3 và plan T3.4 phần 9. Mock có sẵn 4 server mẫu của board (github, figma, postgres-local, playwright) để chụp màn hình.

## Việc còn lại

- **T3.4:**
  - Hộp Thêm proxy › Gateway (board `AddAccountScreen`): segmented Gateway (env) | HTTP | SOCKS5, bảng biến môi trường có tag, kết quả kiểm tra, "Dùng ngay ở Mạng". Hiện là `ProxyDialog` → `AccountDialog[startKind=gateway]` (hộp đầy đủ cũ).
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
