# TG Studio

App desktop để chat và giao việc cho nhiều coding agent (**Claude Code, Codex, Gemini CLI, Kiro CLI**) trên cùng một dự án. Chạy trên macOS và Windows; giao diện Angular, lõi Rust (Tauri 2).

> **Trạng thái: v0.6.6, mốc M5 của đợt làm lại trải nghiệm chính (chat-first).**
>
> Đã có:
> - chat nhiều câu trong một phiên agent, 3 quyền (Chỉ hỏi, Hỏi trước, Tự động), làm thẳng trong thư mục hoặc trong bản nháp;
> - đính kèm ảnh chụp màn hình và tệp vào tin nhắn (dán, kéo thả, nút +);
> - tab Thay đổi kiểu git: commit hoặc hoàn tác theo tệp, Push và Tạo PR;
> - terminal riêng cho từng cuộc trò chuyện; thiết lập dự án (script chuẩn bị bản nháp, lệnh kiểm tra sau mỗi lượt);
> - agent tự giao một phần việc cho agent khác, hiện lồng trong cuộc trò chuyện;
> - chạy song song, so sánh và ghép kết quả, Theo các bước, bảng Agent;
> - Chi phí: giá, ngân sách, CSV, hạn mức gói Claude và Codex;
> - MCP, gọi skill bằng `/`, báo khi có bản mới.
>
> Đã kiểm chứng với Claude và Codex thật; Gemini, Kiro, phần agent con và đính kèm chưa.
>
> Còn lại: nghiệm thu trên máy thật macOS và Windows, ký số, tự cập nhật. Xem [docs/02-roadmap.md](docs/02-roadmap.md); cách dùng: [docs/user-guide.md](docs/user-guide.md).

## Giao diện

**Bắt đầu:** màn đầu hỏi agent nên làm gì, ghi tên dự án, nhánh và số tệp chưa commit. Dưới ô chat là thẻ của từng agent (model, phần hạn mức đã dùng) và ba cách bắt đầu: Hỏi về code, Sửa lỗi, Lên kế hoạch → review.

![Màn bắt đầu với thẻ agent và ba cách bắt đầu](docs/images/chat-home.png)

**Chat với agent:** cột trái là dự án và các cuộc trò chuyện, có nhãn trạng thái (Đang làm, Chờ duyệt, Xong, Lỗi). Lượt đã xong gom các bước vào một dòng "Đã làm trong 2s · 3 bước · 1 tệp", bấm để xem đủ; câu trả lời hiển thị Markdown. Panel phải tự mở khi agent có kế hoạch, giao việc hoặc sửa tệp đầu tiên.

**Đính kèm ảnh và tệp:** dán ảnh chụp lỗi giao diện (Ctrl+V), kéo thả tệp vào ô chat hoặc bấm nút **+**. Ảnh hiện thành ảnh nhỏ, tệp thành thẻ tên, bấm × để bỏ. Ảnh gửi thẳng cho agent nhận ảnh (Claude, Codex…), tệp chữ nhỏ gửi kèm nội dung, tệp khác gửi đường dẫn để agent tự mở. Tệp lưu trong thư mục dữ liệu của app, không ghi vào repo, và vẫn hiện khi mở lại cuộc trò chuyện.

![Tin nhắn có ảnh chụp lỗi và tệp đính kèm](docs/images/attach.png)

**Thay đổi kiểu git:** tab Thay đổi giống Source Control. Đầu tab ghi tổng (ví dụ "12 tệp · +340 −120") và có ô nội dung commit gợi ý sẵn từ yêu cầu. Tệp chia hai nhóm: tệp agent sửa (mặc định chọn để commit) và tệp bạn tự sửa trước đó (mặc định không chọn). Commit chỉ lấy tệp đã chọn. Hoàn tác trả tệp về đúng như trước khi agent sửa, không về commit cuối, nên phần bạn đang sửa dở không mất. Dòng nhánh cho biết số commit chưa đẩy, có nút **Push** và **Tạo PR** (cần GitHub CLI `gh`); app không bao giờ push `--force`. Editor chỉ đánh dấu đoạn agent sửa bằng vạch màu, không còn duyệt từng đoạn.

![Chat, thẻ thay đổi và tab Thay đổi](docs/images/chat-review.png)

**Agent con:** khi task có phần làm độc lập được, agent đang làm (ví dụ Claude) tự giao phần đó cho Codex hoặc một Claude khác chạy song song.

- Ở Tự động thì agent tự giao, tự đợi và tự gộp kết quả. Ở Hỏi trước thì app hỏi bạn trước khi giao.
- Mỗi agent con là một dòng lồng trong tin nhắn của agent đã giao: trạng thái, thời gian, chi phí, bước đang làm. Bấm vào để xem nhật ký của nó.
- Subagent có sẵn của Claude Code cũng hiện như vậy.

![Claude giao Codex viết test và một Claude phụ cập nhật docs](docs/images/delegate.png)

**View Code (Ctrl+3 / ⌘3):** cây tệp có chữ A/M cho tệp agent thêm hoặc sửa, tab có chấm khi tệp đã đổi, dòng đường dẫn ghi "Claude Code đã sửa N dòng · Xem diff". Thanh dưới editor báo khi agent đang sửa đúng tệp bạn mở.

![View Code với cây tệp, editor và terminal](docs/images/code.png)

**Terminal:** khung dưới của view Code mở sẵn, mỗi cuộc trò chuyện một shell, mở đúng thư mục agent đang làm (bản nháp hoặc thư mục dự án). Lệnh hỏng có nút **Nhờ Claude sửa** gửi output lỗi vào cuộc trò chuyện. Tab Log bên cạnh xem log của từng lượt.

![Terminal của cuộc trò chuyện trong view Code](docs/images/terminal.png)

**Thiết lập dự án:** nút ⋯ cạnh tên dự án ở cột trái mở trang của dự án; sửa đến đâu lưu đến đó.
- *Script chuẩn bị* chạy một lần trong mỗi bản nháp mới, trước khi agent bắt đầu (ví dụ `npm ci`, chép `.env` qua `TG_ROOT_PATH`).
- *Kiểm tra sau mỗi lượt* (bật/tắt được) chạy sau mỗi lượt agent có sửa tệp; hỏng thì app gửi lỗi cho agent tự sửa, tối đa số lần bạn chọn. Dưới mỗi ô ghi lần chạy gần nhất.
- *Mặc định cho dự án này*: agent, nơi làm việc và nhánh gốc của bản nháp riêng cho thư mục này.

![Thiết lập dự án](docs/images/project-settings.png)

**Duyệt lệnh:** thẻ duyệt ghim ngay trên ô chat, kể cả thẻ của agent con.

![Thẻ duyệt lệnh](docs/images/approval.png)

**Gọi skill:** gõ `/` ở đầu ô chat (Codex: `$`) để chọn skill của dự án, của máy, của plugin hoặc lệnh của agent; Tab hoặc Enter để chèn. Danh sách đọc từ chính agent, không tốn token.

![Danh sách skill khi gõ /](docs/images/skills.png)

**Chọn agent, model và quyền:** danh sách model và mức suy nghĩ đọc từ chính CLI. Cuối menu là Giao cho nhiều agent và Theo các bước.

![Menu chọn agent, model và mức suy nghĩ](docs/images/agent-menu.png)

**Chạy song song và so sánh:** cùng một yêu cầu cho nhiều agent, chọn một bản hoặc ghép từng thay đổi rồi chạy test trên bản ghép.

![So sánh và ghép kết quả của nhiều agent](docs/images/compare.png)

**Agent (Ctrl+2 / ⌘2):** mọi phiên trên các dự án trong bốn cột Đang chạy · Cần bạn · Xong · Lỗi, với số liệu trong ngày (đang chạy, cần bạn, xong, chi phí, token). Duyệt lệnh ngay trên thẻ, lọc theo dự án.

![Màn Agent](docs/images/mission-control.png)

**Sử dụng và chi phí:** chi phí và token theo ngày theo agent, bảng giá, ngân sách, xuất CSV. Thanh dưới cùng hiện hạn mức gói 5 giờ / 7 ngày (bấm để cập nhật), tài nguyên máy và phiên bản đang chạy.

![Màn Sử dụng và chi phí](docs/images/usage.png)

<sub>Ảnh chụp ở chế độ mock (`npm start`), dữ liệu là mẫu. Chụp lại: `npm start -- --port 4321`, rồi `node scripts/capture-screens.js` (cần Playwright; ảnh vào `docs/images/`, chụp riêng vài ảnh: `node scripts/capture-screens.js http://localhost:4321/ code,usage`) và `node scripts/capture-ui-review.js` (ảnh của trang review và trang tải).</sub>

**Review giao diện:** mở `docs/ui-review/index.html` trong trình duyệt (bản trên trang tải: `/ui-review/`).
- **Bộ sưu tập** (mặc định) hiện 21 màn hình theo luồng, lọc theo luồng, màn mới có nhãn "Mới"; bấm để xem lớn.
- **Review** để đánh dấu Đạt / Cần sửa và chép kết quả.
- **Toàn cảnh** xếp các màn trên một bảng kéo, phóng to được; **▶ Trình chiếu** chạy lần lượt từng màn kèm chú thích.

## Cài môi trường (một lần)

macOS:

```bash
xcode-select --install
```

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

Cần Node 20 trở lên (`node -v`; dùng nvm cũng được).

Windows: cài Rust (rustup), Node 20+, và *Visual Studio Build Tools* với gói "Desktop development with C++".

Agent nào muốn dùng thì cài CLI của agent đó và đăng nhập một lần trong terminal (`claude`, `codex`, `gemini`, `kiro-cli`). Trên Windows, Sửa code với Claude dùng `claude.exe` của Claude Code đã cài (bộ cài chính thức `irm https://claude.ai/install.ps1 | iex`, hoặc `npm i -g @anthropic-ai/claude-code` bản 2.x). Chế độ Sửa code chạy qua adapter ACP; cài sẵn thì khỏi tải bằng `npx` mỗi lần mở phiên:

```bash
npm i -g @agentclientprotocol/claude-agent-acp@0.100.0 @agentclientprotocol/codex-acp@2.5.0
```

## Chạy

```bash
npm install
```

```bash
npm run dev          # app desktop (Angular + Tauri), sửa code là tự reload
```

```bash
npm start            # chỉ UI trong trình duyệt, chế độ mock, không cần Rust
```

Lần đầu `npm run dev` tải và biên dịch các crate Rust, mất vài phút; những lần sau nhanh.

Kiểm tra trước khi xong việc:

```bash
npm run build
```

```bash
npm test -- --watch=false
```

```bash
(cd src-tauri && cargo test)
```

Đóng gói: `npm run build:app` (bộ cài của máy đang chạy, ở `src-tauri/target/release/bundle/`) hoặc `npm run build:mac` (macOS universal). Mỗi bản gửi đi đều nâng phiên bản bằng `npm run release -- patch|minor|major`. Chi tiết, kể cả trang tải cho người ngoài repo: [docs/07-release.md](docs/07-release.md).

## Dùng thử

1. Lần đầu mở, hướng dẫn dò CLI, đăng nhập và chọn thư mục dự án.
2. Gõ yêu cầu ở ô chat giữa màn hình, chọn agent và quyền (Chỉ hỏi, Hỏi trước, Tự động), rồi Enter.
3. Duyệt lệnh khi agent hỏi. Xong thì mở tab **Thay đổi**, chọn tệp và **Commit**, hoặc hoàn tác.

Gợi ý câu đầu tiên: *"Giải thích cấu trúc thư mục này trong 5 gạch đầu dòng"* (chỉ đọc tệp, không sửa gì).

Chi tiết: [docs/user-guide.md](docs/user-guide.md).

## Lưu ý

- **Quyền:** Chỉ hỏi chạy với cờ chặn ghi của CLI (Claude `--permission-mode plan`, Codex `--sandbox read-only`); Gemini và Kiro không có cờ đó nên chạy qua ACP trong bản nháp tạm. Hỏi trước và Tự động chạy qua ACP; ở Tự động, lệnh nằm trong danh sách cấm vẫn bị chặn.
- **Sửa code** cần thư mục là repo Git có ít nhất một commit; nếu chưa có, app đề nghị khởi tạo.
- **Kiro CLI:** không có chế độ headless, chỉ chạy qua ACP (`kiro-cli acp`); chưa kiểm chứng với Kiro thật.
- **Chi phí:** Claude Code tự báo tiền. Codex, Gemini chỉ có token; nhập bảng giá ở màn Chi phí để ước tính.
- **PATH trên macOS:** app mở từ Finder không thấy PATH của terminal (nvm, Homebrew). Lõi Rust tự hỏi login shell và thêm các thư mục cài quen thuộc; xem `src-tauri/src/system/env.rs`.

## Cấu trúc

```
src/app/                 giao diện
  core/                  protocol (kiểu chung với Rust), backend (Tauri | mock)
  services/              state dùng chung: runs, agents, usage, app (UI, layout, terminal, đính kèm)
  layout/                khung app: cột trái, thanh tiêu đề, thanh dưới, thiết lập dự án
  features/              mỗi màn một thư mục: chat, files, editor, changes, compare,
                         workbench (khung dưới, terminal), monitor, usage, connections, agents
  shared/                ui/ widget dùng chung, utils/ hàm thuần
src-tauri/src/           lõi Rust
  agents/                danh sách agent, dò CLI, model và lệnh của agent
  acp/                   ACP client (JSON-RPC), fs và terminal cho agent
  tasks/                 task sửa code: phiên, thay đổi, agent con, phiên mở sẵn
  workspace/             dự án, worktree, diff, ghép, push/PR, hook dự án
  integrations/          tg-bridge, MCP, skills, chính sách lệnh
  usage/                 chuẩn hoá token và chi phí, sổ usage
  store/                 lịch sử (SQLite)
  system/                PATH, tài nguyên, chẩn đoán, phiên bản, terminal, đính kèm
docs/ARCHITECTURE.md     kiến trúc và hợp đồng sự kiện
```

## Tài liệu

| File | Nội dung |
|---|---|
| [docs/user-guide.md](docs/user-guide.md) | Hướng dẫn sử dụng |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Kiến trúc code, hợp đồng sự kiện |
| [docs/01-product-spec.md](docs/01-product-spec.md) | Tầm nhìn, người dùng, tính năng từng màn |
| [docs/02-roadmap.md](docs/02-roadmap.md) | Lộ trình, checklist, rủi ro |
| [docs/03-agent-integration.md](docs/03-agent-integration.md) | ACP và headless, từng agent, luồng quyền, worktree |
| [docs/04-usage-and-cost.md](docs/04-usage-and-cost.md) | Token, chi phí, hạn mức, sổ usage, ngân sách |
| [docs/05-mcp-skills-plugins.md](docs/05-mcp-skills-plugins.md) | MCP, skills, tg-bridge |
| [docs/06-design-system.md](docs/06-design-system.md) | Màu, chữ, component, trợ năng |
| [docs/07-release.md](docs/07-release.md) | Phát hành, ký số, trang tải, CI |
| [docs/superpowers/specs/](docs/superpowers/specs/) | Thiết kế: chat-first, agent con và thay đổi kiểu git |
| [CHANGELOG.md](CHANGELOG.md) | Thay đổi theo phiên bản |

## Lộ trình

Đang làm lại trải nghiệm chính theo [thiết kế chat-first](docs/superpowers/specs/2026-11-04-chat-first-design.md), M-D và M1–M4 đã xong; M0 (Windows) và M5 đã xong phần code, còn nghiệm thu trên máy thật macOS và Windows. Đóng gói (ký số, notarize, tự cập nhật) tạm dừng tới sau M5 vì cần tài khoản và chứng chỉ của chủ repo. Chi tiết: [docs/02-roadmap.md](docs/02-roadmap.md).
