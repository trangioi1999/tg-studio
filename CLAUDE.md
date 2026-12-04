# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

Tệp này được gửi kèm **mọi lượt gọi** của agent, nên chỉ giữ luật và chỉ dẫn. Chi tiết từng phần nằm ở `docs/internals.md` (tìm theo tên mục, chỉ đọc mục cần), sơ đồ và hợp đồng event ở `docs/ARCHITECTURE.md`. Đừng thêm đoạn mô tả dài vào đây: thêm vào `docs/internals.md`.

## Lệnh

```bash
npm install                     # lần đầu
npm run dev                     # app desktop (Tauri + Angular), cần Rust
npm start                       # chỉ UI trong trình duyệt, MockBackend, không cần Rust
npm run build                   # build Angular
npm test -- --watch=false       # test Angular (Vitest); thêm --include <spec> cho một tệp
npm run check:i18n              # chữ tiếng Việt ngoài t(), mã lỗi Rust lệch từ điển
(cd src-tauri && cargo test)    # test Rust; thêm tên test để chạy một test
```

Test thật với CLI (tốn token, `-- --ignored`): `TG_LIVE_ACP=1 cargo test live_claude|live_codex`; tg-bridge cần `cargo build` rồi `TG_BRIDGE_EXE=$PWD/target/debug/tg-studio`. Chưa có lint; Prettier có `.prettierrc`.

## Kiến trúc ngắn

Tauri 2: UI Angular 22 (standalone, signals, zoneless) gọi lõi Rust; lõi chạy agent CLI (`claude`, `codex`, `gemini`, `kiro-cli`) thành tiến trình con, qua ACP hoặc `claude -p` (`AgentConn`: `AcpClient`, `ClaudeConn`).

- `src/app/`: `core/` (`AgentBackend`, `protocol.ts`, `mock/`) · `services/` (state dùng chung) · `layout/` (khung app) · `features/<màn>/` (component) · `shared/` (`ui/`, `utils/` hàm thuần) · `i18n/` (`vi/` chuẩn, `en/` cùng khoá). Component chỉ ở `features/` và `layout/`; spec nằm cạnh tệp.
- `src-tauri/src/`: `agents/` · `tasks/` (`mod.rs` vòng đời, `session.rs` `TaskSession`, `headless.rs`, `warm.rs`, `delegate.rs`) · `acp/` · `workspace/` · `integrations/` (bridge, mcp, skills, policy) · `store/` (SQLite) · `usage/` · `accounts/` · `system/`.
- Một `Run` là một phiên agent sống nhiều câu; `turn_end` đưa run về `idle`, `exit` chỉ khi tiến trình kết thúc.

## Luật bắt buộc

- **Hai backend:** mọi giao tiếp với lõi qua `AgentBackend`; thêm phương thức thì cài ở cả `TauriBackend` và `MockBackend`. Lệnh Tauri mới đăng ký trong `generate_handler!` (`lib.rs`) theo đường dẫn module thật. `protocol.ts` khớp struct Rust (`camelCase`).
- **Tiến trình con:** luôn `env::command`/`env::std_command` (không `Command::new`) và PATH từ `env::login_path()`; lệnh git app tự chạy kèm `worktree::SAFE_GIT`.
- **Chỉ hỏi:** `headless_args` luôn kèm cờ chặn ghi của CLI; agent chưa kiểm chứng cờ thì trả `None`.
- **Usage:** `inputTokens` không gồm phần đọc cache; đổi định dạng usage phải có unit test trong `usage/mod.rs`. Luôn truyền `startedAt` vào `estimateCost`/`costOf`.
- **Lỗi lõi:** lệnh Tauri trả `Result<_, AppError>`, tạo bằng `app_err!("module.tên", "Câu tiếng Việt {x}", x = …)`; mỗi mã có khoá `err.<mã>` ở `vi` và `en`. UI so lỗi bằng `errorCode(e)`, không so chữ.
- **Song ngữ:** chữ hiển thị qua `t('vùng.khoá', params)` có khoá ở `vi` và `en`; chữ gửi cho agent giữ tiếng Việt, đánh dấu `// i18n: agent`.
- **Giao diện:** đọc skill `tg-design` trước khi sửa UI. Component không có style riêng: CSS ở `src/styles.scss` với tiền tố class riêng cho từng màn, màu chỉ là biến (giá trị màu chỉ ở `src/theme/_palette.scss`). Đúng ở cả theme sáng và tối.
- **An toàn:** không nới CSP, không `bypassSecurityTrust*`; MCP không ghi vào cấu hình của agent, token không lên dòng lệnh.
- **Giao việc cho Codex:** trong TG Studio dùng tool tg-bridge `delegate`/`handoff_to`, đừng chạy `codex exec` ngầm.
- **Trước khi xong:** `npm run build`, `npm test -- --watch=false`, `npm run check:i18n`, và `cargo test` nếu đụng Rust.

## Mục trong `docs/internals.md`

Đọc mục liên quan trước khi sửa phần đó: Thứ tự event · Hai backend · Quy ước usage · Chi phí · Trạng thái dừng · PATH · Phiên bản · Tài nguyên · claude.exe cho adapter (Windows) · Đính kèm · Kiro qua ACP · Giao việc hay chuyển hẳn · Tiến trình con · An toàn · Mở thư mục · Xem source · Tiếp tục hay bắt đầu mới · Phiên nhiều câu · Usage nhiều câu · Chế độ duyệt · Hạn mức Kiro · Hạn mức · Chỉ hỏi chạy trên thư mục thật · Chỉ hỏi của Claude là phiên sống · Thay đổi kiểu git · Gemini, Kiro · Lịch sử · Phiên mở sẵn · Task sửa code · Claude không qua adapter ACP · Chỉ hỏi của Claude làm thẳng · Chạy song song · Pipeline · CSS của Monaco · Agent con · tg-bridge · MCP · Hạn mức gói · Xoá cuộc trò chuyện · Chỉ hỏi → làm luôn · Skill và lệnh của agent · Onboarding · Thông báo · Gửi tin · Quyền và nơi làm việc · Chọn model · Dòng chat · Thanh tiêu đề · Layout · Cuộc trò chuyện · Cỡ khung · Tab xem trước · Push và PR · Terminal · Log ở khung dưới · Hook dự án · Không duyệt từng đoạn · Ảnh nền · Tài khoản và gateway · Proxy · Phím tắt · Editor · Giao việc cho Codex · Song ngữ · Lỗi lõi · Giao diện.

## Quy trình

- Đặc tả: `docs/01`–`07`; lộ trình `docs/02-roadmap.md`; hướng dẫn người dùng `docs/user-guide.md`. Đang làm lại theo `docs/superpowers/specs/2026-11-04-chat-first-design.md`; đóng gói tạm dừng tới sau M5.
- Commit message tiếng Anh theo Conventional Commits (`feat(scope): …`, `fix(…)`, `docs(…)`).
- Phát hành: mỗi bản build gửi đi đều nâng phiên bản bằng `npm run release -- patch|minor|major`, rồi `npm run build:mac` và `git push --follow-tags` (`docs/07-release.md` §6, trang tải §8).
- **Không workflow nào tự chạy** (CI, Release, Download site chỉ chạy khi chủ repo bảo); đừng tự `gh workflow run`.
