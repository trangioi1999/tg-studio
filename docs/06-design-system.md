# 06 · Design system v2

Nguồn thiết kế: bộ board trong `docs/design/boards/` (xuất từ canvas "TG Studio · Design system v2"). Mỗi board là một tệp `.dc.html`; danh sách và cách đọc ở `docs/design/README.md`. Kế hoạch đưa vào app: `docs/superpowers/plans/2026-12-03-design-v2.md`. Skill cho agent: `.claude/skills/tg-design/SKILL.md`.

Khi board và tài liệu này lệch nhau, **tài liệu này thắng** (board là ảnh chụp một thời điểm). Khi code và tài liệu lệch nhau, sửa code theo tài liệu, hoặc sửa tài liệu trong cùng commit nếu quyết định đổi.

## 1. Nguyên tắc

1. **Giấy ấm, khung lặng, trạng thái rõ.** Nền trung tính hơi ngả hổ phách. Màu rực chỉ dành cho trạng thái run và danh tính agent.
2. **Một cửa sổ, ba view:** Chat (cuộc trò chuyện), Code (dự án), Agents (mọi thứ đang chạy). Cài đặt là màn riêng.
3. **Sáng là mặc định, tối là bản đầy đủ.** Mọi màn phải có cả hai; không màn nào chỉ thiết kế cho một theme.
4. **Trạng thái không chỉ dựa vào màu:** luôn kèm chữ hoặc biểu tượng (Running / Needs you / Done / Failed).
5. **App nói thì Tegi nói; agent nói thì Tegi im.** Linh vật chỉ xuất hiện ở chỗ app tự lên tiếng (mục 7).
6. **Mọi thao tác chính có phím tắt** và nhãn phím lấy từ `shared/utils/keys.ts`.

## 2. Màu

### 2.1 Bề mặt và chữ

| Token v2 | Sáng | Tối | Dùng cho |
|---|---|---|---|
| ground | `#E9E7E3` | `#141210` | Sau cửa sổ (khung ngoài) |
| window (`--bg`) | `#FBFAF8` | `#1A1816` | Bề mặt chính |
| sidebar (`--panel`) | `#F6F4F0` | `#1E1C19` | Thanh bên, cây tệp |
| raised (`--raised`) | `#FFFFFF` | `#211F1C` | Composer, thẻ nổi |
| hover (`--hover`) | `#F1EDE6` | `#25221E` | Hover, tin của người dùng |
| selected (`--active`) | `#F7ECD9` | `#2A2117` | Hàng đang chọn |
| line (`--line`) | `#EBE6DE` | `#2C2925` | Viền, phân cách |
| line-strong | `#DDD6CB` | `#36322C` | Viền ô nhập, nút viền |
| ink (`--text`) | `#24211D` | `#ECE7DF` | Chữ chính |
| ink-2 (`--text-2`) | `#48433C` | `#E3DDD2` | Chữ phụ |
| muted (`--muted`) | `#625B52` | `#B5AEA3` | Nhãn, metadata |

Chữ phụ và nhãn đậm hơn board một nấc, chữ thân dùng Figtree 450 và không ép `-webkit-font-smoothing: antialiased`: người dùng thấy chữ mờ trên màn hình thật (Windows/WebView2 và macOS).

### 2.2 Nhấn (accent)

| Token | Sáng | Tối |
|---|---|---|
| `--accent` | `#C2891C` | `#F0B453` |
| accent-text (chữ trên nền sáng) | `#8A5D08` | `#F0C06A` |
| accent-soft (nền) | `#FBF1DC` | `#3A2C14` |

Accent dùng cho: nút chính, focus ring (2 px, offset 1 px), hàng đang chọn, Tegi. Không dùng accent để báo trạng thái.

### 2.3 Trạng thái (màu "to" duy nhất)

| Trạng thái | Token | Sáng | Nền nhạt | Tối |
|---|---|---|---|---|
| Running | `--run` | `#2F6FD0` | `#E6EEFA` | `#7FB0F5` |
| Needs you | `--wait` | `#B06A00` | `#FBEFDC` | `#F0B453` |
| Done | `--done` | `#23824F` | `#E3F2EA` | `#8FD19E` |
| Failed | `--fail` | `#C2402F` | `#FAE5E1` | `#F29B8B` |

Diff: thêm `#E3F4E8`, xoá `#FBE6E2` (tối: trộn 14 % màu trạng thái với `--bg`).

### 2.4 Agent

Agent nhận diện bằng **logo** (`public/agents/*.svg`, `tg-agent-avatar`), không bằng màu khung. Màu chỉ có hai việc:

| Agent | Biểu đồ (`AGENT_META[a].chart`) | Vạch editor/diff (`AGENT_META[a].color`) |
|---|---|---|
| Claude | `#D97757` | `#D97757` |
| Codex | `#1F9E89` | `#1F9E89` |
| Gemini | `#4B7BEC` | `#4B7BEC` |
| Kiro | `#B75CC2` | `#B75CC2` |

Bảng màu biểu đồ đã qua bộ kiểm của skill dataviz (khác biệt sắc độ và độ sáng, đọc được trên cả hai nền). Codex không dùng xám (trượt chroma), Kiro không dùng tím `#9B84E6` (quá gần Gemini). Thêm agent: chạy lại bộ kiểm trước khi chọn màu.

### 2.5 Ngưỡng hạn mức

Thanh hạn mức và con số cùng đổi màu: < 60 % mực thường, ≥ 60 % `--wait`, ≥ 80 % `--fail`.

## 3. Chữ

| Vai trò | Font | Cỡ / độ đậm | Ghi chú |
|---|---|---|---|
| Display | Figtree | 34–44 / 700, `-0.02em` | Màn trống, onboarding |
| Title | Figtree | 22 / 600, `-0.01em` | Tiêu đề màn (`tg-page` H1) |
| Heading | Figtree | 15 / 600 | Tiêu đề khối |
| Body | Figtree | 14 / 400, line-height 1.5 | Tin nhắn, mô tả |
| UI | Figtree | 13 / 500 | Nút, hàng, tab |
| Label | Figtree | 11 / 700, CAPS, `.09em` | Nhãn nhóm |
| Code | JetBrains Mono | 13.5, line-height 1.75 | Editor, terminal, diff |
| Số | JetBrains Mono, `tabular-nums` | theo ngữ cảnh | Chi phí, token, thời lượng |

Font phải **đóng gói cùng app** (CSP không cho tải từ mạng): dùng gói `@fontsource-variable/figtree` và `@fontsource-variable/jetbrains-mono`, khai báo trong `angular.json` `styles`. Không thêm `<link>` tới Google Fonts.

## 4. Khoảng cách, bo góc, độ nổi

- Lưới 4 px: 4 (khe icon) · 8 (đệm chip) · 12 (đệm hàng) · 16 (đệm thẻ) · 24 (lề luồng chat) · 32 (lề trang) · 56 (đỉnh trang).
- Bo góc: xs 6 · sm 8 · md 10 · lg 14 · win 18.
- Ba mức nổi: **phẳng** (viền 1 px), **nổi** (composer: viền + bóng mềm), **lớp phủ** (modal, popover: `--shadow-pop`).
- Icon 16 px, nét 1.7 px, đầu tròn. Vùng bấm ≥ 32 px.

## 5. Chuyển động

| Token | Thời lượng | Dùng cho |
|---|---|---|
| `--t-instant` | 80 ms | Nhấn nút, đổi checkbox |
| `--t-quick` | 140 ms | Hover, tooltip, chip |
| `--t-base` | 220 ms | Popover, panel, tab |
| `--t-slow` | 360 ms | Modal, toast, chuyển màn |
| loop | 1.2–4 s | Chấm "đang nghĩ", spinner, Tegi thở |

| Easing | Giá trị | Dùng cho |
|---|---|---|
| `--ease-standard` | `cubic-bezier(.4,0,.2,1)` | Đổi trạng thái tại chỗ |
| `--ease-decel` | `cubic-bezier(.2,.8,.2,1)` | Thứ đi vào màn hình |
| `--ease-accel` | `cubic-bezier(.4,0,1,1)` | Thứ rời màn hình |
| `--ease-spring` | `cubic-bezier(.3,1.6,.5,1)` | Thành công, tim, Tegi nhảy |

Quy tắc:
- Chuyển động phải nói điều gì đó (trạng thái đổi, có thứ mới đến). Không trang trí.
- Chỉ animate `transform` và `opacity`.
- Tôn trọng `prefers-reduced-motion` **và** `[data-motion='light']` (cài đặt của app): vòng lặp dừng, chuyển cảnh còn fade ≤ 140 ms.
- Board `Motion.dc.html` có 12 mẫu (Trạng thái / Nội dung / Phản hồi & điều hướng) và một lượt chạy dàn dựng 12 s làm chuẩn.
- Mẫu đã có trong `styles.scss` (khối "Motion patterns", T4.2):
  - **Đang chạy:** vòng `mo-ping` toả ra từ chấm (`.tl-dot`, `.pill-dot` của `running`) mỗi 1.6 s.
  - **Chờ bạn:** pill/chấm `needs_you` thở (`mo-breathe`, vòng `--wait-bg` hiện rồi tắt).
  - **Đang nghĩ:** `.dots`, ba chấm nảy 3 px.
  - **Đang khởi động:** thanh mảnh `.mo-indet` dưới "Đang khởi động…".
  - **Đang tải nội dung:** skeleton `.mo-skels > .mo-skel`, thay cho spinner trong menu model, menu lệnh, danh sách skill.
  - **Bước kế hoạch xong:** vòng tròn đầy dần, dấu ✓ hiện.
  - **Thẻ duyệt đến:** trượt lên 14 px, vòng hổ phách mờ đi.
  - **Toast:** vào từ phải (`nt-in`), ra về phải (`animate.leave="nt-out"`).
  - **Đổi view:** nền chọn `.tb-thumb` trượt giữa Chat / Code / Agents; ba nút rộng bằng nhau.
  - **Số đếm đổi:** `.mo-bump` nảy một lần; số được tạo lại bằng `@for (c of [n]; track c)` nên mỗi giá trị mới chạy lại, cả lần hiện đầu.
  - Vòng lặp và one-shot đều đứng yên nhờ `@include still` (`src/theme/_motion.scss`).
  - Lệch board, giữ hành vi thật:
    - Không có hiệu ứng "dòng code mới lóe" trong editor (Monaco chỉ vẽ vạch và con trỏ agent).
    - Thanh khởi động nằm dưới tin chờ, không dưới composer.
    - Chữ của bước kế hoạch đổi màu ngay, không chuyển dần.

## 6. Thành phần chính

Chi tiết từng thành phần nằm trong board; bảng này chỉ chỗ tìm.

| Thành phần | Board |
|---|---|
| Nút, chip, pill trạng thái, ô nhập, switch, segmented | `Components` |
| Thanh bên (dự án → cuộc trò chuyện, dòng trạng thái Tegi) | `Sidebar` |
| Thanh trên (Chat / Code / Agents, chip hiệu năng, chi phí) | `TopBar`, `ContextPerf` |
| Composer (model, quyền, nơi làm việc, `/`, vòng context) | `ComposerMenus`, `SlashCommands` |
| Thẻ duyệt (lệnh, sửa tệp, tool MCP) | `Chat`, `ApprovalEdit`, `ChatDark` |
| Chờ token đầu | `ChatWaiting` |
| Terminal và Log | `Terminal`, `Code` |
| Usage & cost | `Usage` |
| Phiên đang chạy, đóng CLI rảnh | `Sessions` |
| Trạng thái trống / tải / lỗi | `States` |
| Toast và thông báo hệ điều hành | `Notices` |

### 6.0 Icon app và đầu cột trái

- Icon app: Tegi pixel vắt trên cửa sổ terminal (`src-tauri/app-icon.png`, nguồn ở `docs/design/logo/`). Đầu cột trái có hàng `icon 26 px + TG Studio` (700, 14 px) trên nút Trò chuyện mới; khi thu gọn, rail có icon 28 px ở trên cùng. Trang tải dùng cùng icon cho logo và favicon.
- Lệch board, giữ hành vi thật: board `Sidebar` không có hàng thương hiệu; app thêm theo yêu cầu của chủ repo.

### 6.1 Terminal (khung dưới của Code)

- Theo theme (board vẽ terminal luôn tối; app đổi theo yêu cầu người dùng để terminal, log và editor cùng màu với theme). Bề mặt `--t-bg/--t-bar/--t-line/--t-ink/--t-dim/--t-mut` có một bộ cho mỗi theme ở `_palette.scss` (`$terminal-light`, `$terminal-dark`); tối giữ `#1B1916 / #211F1C / #2E2A25 / #E9E3D9 / #9A9286 / #6F685E`. Ở theme sáng, ANSI đen là mực và trắng là xám để chữ không biến mất trên nền sáng.
- Thanh: tab Terminal | Log (Log có badge số lỗi), chip shell theo cuộc trò chuyện hoặc dự án, `+`, rồi Xoá / Phóng to / Thu gọn.
- Khối lệnh: vạch trạng thái bên trái, ✓ hoặc mã thoát + thời lượng, hover hiện Copy / Chạy lại. Khối hỏng có chip **Nhờ <agent> sửa**. Khối đang chạy có spinner và **Dừng ⌃C**.
- Khối lệnh cần shell integration (chuỗi OSC kiểu 633 của VS Code) để biết lệnh bắt đầu, kết thúc và mã thoát. Lõi (`system/shell_marks.rs`) mở zsh với một `ZDOTDIR` tạm (các tệp gọi lại `.zshenv`/`.zprofile`/`.zshrc`/`.zlogin` của người dùng) và bash với `--init-file` (tự đọc profile như shell đăng nhập), đọc dấu trong output và phát event `terminal-command` (`start` có lệnh, `end` có mã thoát và ~4 KB cuối output). Shell khác, Windows, `TG_SHELL_MARKS=0` hay bash đã có trap `DEBUG` thì terminal hiện như hiện nay (xterm thuần).
- Log: chip lọc (Mọi run / theo agent / Chỉ lỗi), ô lọc chữ, công tắc Theo dõi, Chép tất cả. Mỗi dòng: giờ · logo · agent·loại · nội dung. Lọc không đổi `selectedId`.
- Phím: ⌘J bật/tắt panel phải (đã có từ trước, thay cho bật/tắt khung), ⌘K trong terminal xoá màn hình (chỉ macOS; Windows/Linux Ctrl+K là phím của shell; ngoài terminal ⌘K vẫn là Tìm kiếm), ⌃C dừng (xterm gửi thẳng), ⌘⇧L sang Log, ⌘T mở và focus tab Terminal. Phím nằm trong tooltip của tab và nút Xoá.
- Lệch board, giữ hành vi thật: xterm vẽ output nên khối không được vẽ trong dòng chữ; thanh khối (`.tk`, trên xterm) hiện lệnh **mới nhất** với vạch, trạng thái, thời gian và nút, output vẫn ở xterm ngay dưới. Không có prompt `~/dự án main*` trong khối (shell tự vẽ prompt). Mỗi cuộc trò chuyện một shell nên không có `+` shell mới; ⌘T mở terminal của cuộc trò chuyện. **Nhờ <agent> sửa** gửi lệnh, mã thoát và 60 dòng output cuối qua `RunsService.sendMessage` cho run đang chọn, chỉ khi phiên đang rảnh; không có cho mã 130 (⌃C). **Phóng to** cho khung dưới chiếm cả panel phải (các pane chỉ ẩn).

- View Code (board `Code`): khung dưới mở sẵn khi vào view Code (thu gọn ở đó thì lần sau vẫn thu gọn, `tg.codeTermFolded`); về Chat thì khung gập lại. Thanh trạng thái của editor ghi `<Agent> is editing this file` (chấm sống, chữ `--accent-text`) ở đầu phải khi agent đang ở tệp đó; tab có chấm cho tệp đã đổi, breadcrumb có `<Agent> edited N lines · Review diff`, cây tệp có chữ A/M.
- Lệch board, giữ hành vi thật: board vẽ ba khối lệnh mẫu (git status, test hỏng, npm run dev); app mở shell thật của cuộc trò chuyện nên lúc đầu chỉ có prompt.

### 6.2 Usage & cost

- Đầu trang: khoảng thời gian (Hôm nay / 7 ngày / 14 ngày / Tháng), tài khoản, Xuất CSV.
- Ô lớn: tổng chi + badge so với kỳ trước + thanh ngân sách hôm nay. Ba ô nhỏ: Token / Lượt chạy / Trung bình mỗi lượt.
- Biểu đồ cột chồng theo ngày, màu `chart` của agent, khe 2 px, bo đỉnh 4 px, lưới đô la có nhãn; hôm nay có viền và nhãn số. Hover hiện tooltip. Chú giải kèm tổng.
- "Theo agent": thanh xếp hạng. Hạn mức gói theo tài khoản (ngưỡng mục 2.5). Bảng "Cuộc trò chuyện tốn nhất": logo, In / Out / Cache, thanh chi phí.

### 6.3 Cài đặt › Kết nối

- Đầu trang: segmented `MCP servers · N | Skills · N` (N của MCP gồm tg-bridge; N của Skills là tổng skill các agent báo), bên phải nút tối **+ Add server**, hoặc **Import folder** + **+ New skill**.
- MCP: lưới 1.5fr / 1fr. Trái: tg-bridge rồi từng server (chữ tắt 34 px = hai ký tự đầu của tên, dòng mono `transport · lệnh/host · N tools` hoặc `· <dự án> only`, lỗi kiểm tra thay cho dòng đó), pill `Always on` / `Connected` / `Error` / `Off` / `Not tested` (lỗi kiểm tra thắng `Off`), công tắc 36×20. Phải: thẻ của hàng đang chọn (Command, Secrets "· stored in Keychain", Available to, Scope, Tools · N, Test connection / Edit / Remove).
- Lệch board, giữ hành vi thật: chữ tắt không chọn tay (board có GH, FG, PG); mẫu GitHub/Filesystem/Playwright nằm trong hộp Thêm server ("Start from").
- Skills: chip agent (logo 16, tên ngắn, số), ô Filter skills (≥ 220 px); nhóm = nhãn CAPS + đường dẫn mono, lưới 3 cột thẻ `/tên` (Codex `$tên`) + tag `project` / `user` / `plugin`.
- Lệch board, giữ hành vi thật: chip **Library** (thư viện SKILL.md của app) sau các agent; nút đọc lại cạnh ô lọc; nút Cài / Cập nhật / Đưa vào thư viện trong thẻ; nhóm "Có trong thư viện, <agent> chưa có".

### 6.3a Cài đặt › Mạng và bảng chuyển nhanh (boards `SettingsNetwork`, `QuickSwitch`)

- Board: một nhóm chọn Trực tiếp | Qua một proxy cho mọi agent; thẻ phải là kết quả kiểm tra.
- Lệch board, giữ hành vi thật: mỗi agent có đường riêng. Nhóm chọn bên trái vẫn đặt chung cho mọi agent (gateway chỉ cho Claude); khi các agent khác nhau thì không radio nào được chọn và dưới danh sách ghi "đường khác nhau". Thẻ phải thành **Đường của từng agent**: logo, tên ngắn, ô chọn (Trực tiếp, các proxy đã lưu, gateway chỉ ở hàng Claude) cao 32 px, kết quả kiểm tra mono bên phải. Bảng chuyển nhanh thay nhóm radio Proxy bằng bốn hàng như vậy; dòng tóm tắt ghi "mỗi agent một đường" khi khác nhau. Thẻ proxy ở tab Proxy ghi tên các agent đang dùng nó.

### 6.4 Chat

- Composer: chip có chữ (12.5 px, viền `--line`, nền `--raised`, bo 8): `<logo> Claude · <model> ⌄`, quyền (`Ask first` / `Ask only` / `Autonomous`), nơi làm việc (`In place` / `Draft · <nhánh>`); vòng context kèm số mono `62% · 124k / 200k`; nút gửi tối 32 px bo 10 (Dừng cùng kiểu).
- Thẻ duyệt (board `ChatDark`, cả hai theme): nền `--wait-tint`, viền `--wait-line`, bo 12; đầu thẻ là Tegi đầu 36 px (vòng `--wait` nhấp nháy, chấm `--wait` góc dưới) + `<Agent> wants to run a command` (sửa tệp: `wants to edit a file`, còn lại `wants to use a tool`) + dòng phụ `Tegi is holding the run until you choose`; lệnh trong hộp mono nền `--raised`; nút theo thứ tự **Allow once ⏎** (tối) · **Always allow <luật>** · **Deny**. Khi thẻ mở, Tegi của dock ẩn để chỉ có một Tegi chuyển động.
- Chữ: tin người dùng và câu trả lời của agent 14 px (× cỡ chữ chat), câu trả lời màu `--text`, line-height 1.55; bong bóng người dùng đệm 10/14, viền `--line`.
- Tin của agent: logo 24 · tên ngắn 600 13 px · dòng meta mono 11.5 px `--faint` `<model> · <thời lượng> · <chi phí>`.
- Lệch board, giữ hành vi thật: không có hàng tiêu đề riêng trong chat (tiêu đề, thư mục, nhánh đã ở thanh tiêu đề; chỗ đó là tab Chat | Plan & notes), pill trạng thái nằm ở từng lượt; nút **+** (tệp, lệnh) thay cho kẹp giấy và "@ Add context", chưa có nút Delegate trong composer (agent tự gọi `delegate`); quyền và nơi làm việc của lượt nằm trong tooltip của dòng meta; thẻ duyệt vẫn gắn trên composer, phím tắt hiện theo hệ điều hành (`⌘↵` / `Ctrl+↵`), meta bên phải là tiêu đề tool (app chưa biết "Step N of the plan"); board `Chat` vẽ icon terminal ở đầu thẻ và meta "Step 5 of the plan", app theo `ChatDark` (Tegi) vì `06` §7 đặt Tegi ở thẻ duyệt.

- Thẻ Plan trong tin của agent (`tg-plan-card`, CSS `pc-`): sau đoạn chữ đầu của lượt (chưa có chữ thì ở đầu), bo 12, đầu thẻ icon danh sách + **Plan** + `N of M done` + thanh 120×4 `--done`; mỗi bước vòng 18 px (xong: nền `--done` có ✓; đang làm: viền `--wait` và meta mono `running` / `needs you`; chưa làm: viền `--line-strong`, chữ `--faint`).
- Agent con trong tin (`tg-delegations`): đầu hàng có nút ⤢ mở cửa sổ agent con; khi đang chạy pill là `● thời gian` và ngay dưới là khung terminal tối (`tg-terminal-scope`) với 3 dòng cuối (bước đang làm `--wait`, ✓ `--done`, lỗi `--fail`, lời agent `--muted`); xong thì về một dòng tóm tắt.
- Nhật ký làm việc của lượt đã xong (board `ChatDark`): gộp thành một dòng `Worked for 2m 14s · 9 steps · 3 files` (lỗi thì thêm `· N errors` màu `--fail`), bấm mở danh sách đủ; lượt đang chạy hoặc đang chờ duyệt vẫn hiện ba bước cuối và gộp phần trước.
- Agent con do agent khác làm: đầu hàng ghi `Handed to <Agent>` (board `Chat`).
- Panel phải tự mở một lần cho mỗi cuộc trò chuyện khi lượt có kế hoạch, agent con hoặc thay đổi đầu tiên (board `Chat` vẽ panel mở sẵn); đóng tay thì không tự mở lại.
- Nền vùng chat: vệt `radial-gradient(600px 420px at 70% 100%, var(--glow), transparent)` (`--glow` hai theme), tắt khi có ảnh nền.
- Panel phải: tab **Progress** | **Changes N** (huy hiệu tối) | **Files**. Progress (CSS `pg-`): nhãn CAPS `Plan · d / t` với vòng 14 px và dòng phụ cho bước đang làm; `Agents in this chat` (logo 18, tên ngắn đậm, `vai trò · trạng thái`, chấm màu trạng thái; bấm mở cửa sổ agent); `Context` (chip tệp, đính kèm, MCP, tệp ghi nhớ); thẻ `N files changed · +a −r · ready to commit` + **Review →** mở tab Changes.
- Lệch board, giữ hành vi thật: còn tab **Files** (view Code dùng nó); bước của kế hoạch không có meta `3 files`/`+18` và dòng phụ cho bước đã xong (ACP `plan` chỉ có nội dung và trạng thái); chip Context chỉ có trong phiên đang mở (tool call không lưu đường dẫn vào lịch sử); làn thời gian của tab Agent cũ đã bỏ, xem agent ở màn Agents (⌘2).

- Menu `/` (board `SlashCommands`): hàng đầu `<Agent> commands and skills` + `tab insert` (Tab hoặc ⏎ chèn lệnh đang chọn), nhãn nhóm CAPS, tên lệnh mono cột ≥ 152 px rồi mô tả `--muted` một dòng. Lệch board, giữ hành vi thật: nhóm theo nơi agent báo (Project skills, Skills on this machine, Plugins, Commands), không có "Built in" riêng; lệnh có tham số hiện gợi ý mono giữa tên và mô tả.

### 6.5 Chỉ hỏi (board `AskOnly`)

- Chip quyền khi Chỉ hỏi: màu `--run`, viền `--run-line`, nền `--run-tint`.
- Thẻ kế hoạch: viền `--accent`, bo 14, vòng `0 0 0 3px --accent-soft`; đầu thẻ icon danh sách `--accent-text` + **Proposed plan** + dòng mono `Ask only · nothing has changed` + nút ×; thân là markdown 13.5 px / 1.7; chân nền `--wait-tint`: "Switches this chat to **Ask first** and sends the plan in the same session." + **Do it now** (tối) · **Edit plan** · **Do it in a draft** (chỉ với task). Khi thẻ mở, Tegi của dock ẩn.
- Lệch board, giữ hành vi thật: thẻ nằm trên composer, không trong tin của agent; dòng mono không có đường dẫn `~/.claude/plans/…` (app chỉ giữ nội dung kế hoạch) và có thêm nút × (bỏ kế hoạch); chip quyền ghi "Ask only" (tên của menu quyền) thay cho "Read only", không có hàng tiêu đề với pill "Read only · nothing is written", chip nơi làm việc ẩn khi Chỉ hỏi.

### 6.6 Phiên đã đóng và đề xuất chuyển việc (board `ResumeChat`)

- Thẻ chọn cách tiếp tục: viền `--line`, bo 14, đệm 14; **This session has ended. How should your next message continue?** + `N turns · long` bên phải; lưới thẻ radio (bo 12, viền 1.5 px, chọn: viền `--accent`, nền `--wait-tint`, chấm radio viền 4 px) **Resume** · **Compact first** (chỉ Claude, Sửa code) · **Start fresh** (kèm `~N tokens`); nhãn `SUGGESTED` màu `--accent-text` ở mặc định; tooltip giữ câu giải thích dài.
- Thẻ đề xuất chuyển việc: viền `--line`, bo 12; logo agent nhận + **<Agent> suggests <Agent> for the next step**, việc trong ngoặc kép, nút **Let <A> delegate to <B>** (tối) · **Switch to <B>** · **Dismiss** (không viền).
- Lệch board, giữ hành vi thật: mặc định gợi ý là Start fresh cho cuộc trò chuyện dài (board gợi ý Compact first), Resume cho cuộc ngắn; không có chip "Compact first" trong composer, không có dòng "12 earlier turns · show", không có pill "Session closed · yesterday"; đề xuất chuyển việc giữ thêm dòng tệp mono nếu agent gửi.

### 6.7 So sánh (board `Compare`)

- Đầu: nhãn CAPS `Compare · N agents · same prompt` + yêu cầu 20 px; bên phải trạng thái chờ và **Reload**.
- Thẻ mỗi agent: bo 14, viền `--line`, nền `--raised`; đầu thẻ logo 24 + tên ngắn + model (`default model` nếu không có) + pill trạng thái viết hoa chữ đầu; hàng số 4 cột mono 15 px (time, cost, files, lines `+a −r`, token trong tooltip của cost); danh sách tệp (chữ trạng thái, tên, `+N`); khung xem diff 6 dòng đầu của hunk đầu (nền `--surface-panel`, dòng +/− tô `--done-bg`/`--fail-bg`); tóm tắt là chữ thuần của tin cuối; nút **Use this version** (giãn) + **View changes**. Bản đã chọn có viền `--accent` và vòng `--accent-soft`; khi xác nhận, nút **Apply to repo** tối.
- Dải ghi chú nền `--wait-tint` trước khi chọn: "Using a version applies the whole draft to your folder." + "The other drafts stay until you clean them up."
- Lệch board, giữ hành vi thật: So sánh vẫn mở trong tab Thay đổi của panel phải (không thay màn chính), không có nút Side by side | Per file (Ghép thủ công ở dưới thay cho Per file), không có pill "Recommended" và cột tests (app không chấm điểm hay chạy test cho từng bản), không có nút "Ask Claude to merge the best parts" / "Discard all" ở dải ghi chú (dọn bản nháp nằm ở hộp commit sau khi chọn).

### 6.8 Pipeline (board `Pipeline`)

- Trên đầu cuộc trò chuyện: nhãn CAPS `Pipeline · one draft · steps run in order`, rồi một thẻ cho mỗi bước (bo 14, đệm 12, cao bằng nhau, mũi tên `→` giữa các thẻ): `STEP N` mono + pill trạng thái (Done / Running / Waiting / Failed), logo 24 + tên bước 15 px, mô tả cho bước có sẵn (Plan, Build, Review), dòng mono `thời gian · chi phí`, `thời gian · running` hoặc `starts after step N`. Bước đang chạy nền `--run-tint`, viền `--run-line`; bước chưa tới nền `--surface-panel`; bước đang xem có vòng `--accent-soft`. Bấm thẻ mở run của bước.
- Lệch board, giữ hành vi thật: không có màn Pipeline riêng; khung "live output", thẻ "Hand-off between steps", thẻ "Draft" và "Add a step" không có (log của bước nằm trong chat và khung Log, bản nháp ở tab Thay đổi, bước sửa ở ô chat); không có nút "Pause after this step" (Dừng ở composer dừng bước đang chạy); bước người dùng tự đặt tên không có mô tả.

### 6.9 Cửa sổ agent con (board `AgentWindow`)

- Modal rộng tối đa 1040, bo 18, nền `--bg` trên scrim. Đầu: logo 30, cột tiêu đề (`Codex · sub-agent of Claude` 15 px đậm, dòng phụ 12.5 px `việc · draft of “việc của cha”` khi con làm trong bản nháp), pill trạng thái kèm thời gian khi đang chạy, rồi nút chữ `Pin to log`, `Stop` (chữ `--fail`) và `Esc ✕`. Thân: terminal tối (`tg-terminal-scope`, cả hai theme) bên trái, cột 240 px viền trái với nhãn CAPS Task, Files (chữ trạng thái A/M/D màu, tên, `+N`), Usage (mono `in · out · $ · ctx %`), When done.
- Lệch board, giữ hành vi thật: vẫn giữ danh sách agent của cuộc trò chuyện bên trái (↑↓ đổi agent) và ô nhắn riêng ở đáy cho agent nhận tin (board không có hai phần này); When done chỉ hiện cho agent con (gộp về bản nháp của cha, hoặc đã nằm trong thư mục khi cha làm thẳng); Usage ẩn khi chưa có số; bấm một tệp mở tab Thay đổi của run đó.

### 6.10 Thay đổi (board `Review`)

- Tab Thay đổi của panel phải: thẻ chọn trên cùng (ô chọn ba trạng thái + `N of M selected`, `Select all` / `None`, vạch ngăn, tổng `N files · +a −r`, nút icon Tải lại và Hoàn tác tất cả màu `--fail`); ngay dưới là thẻ commit (nhãn CAPS cùng nút `Viết bằng agent` bên phải, ô mono 5 dòng, ghi chú, nút accent `Commit N selected`); thẻ chọn và thẻ commit ghim trên cùng khi cuộn (`.rv-top`); rồi nhóm theo loại thay đổi `Đã sửa` / `Tệp mới` / `Đã xoá` / `Đổi tên` · N, bấm tiêu đề để thu gọn, gộp tệp của agent và của người dùng (hàng của người dùng có nhãn `bạn`, không có logo, số dòng hay nút hoàn tác) — lệch board (board tách theo agent/người dùng), theo yêu cầu người dùng; mỗi hàng: ô chọn màu accent, chữ trạng thái mono (A `--done`, M `--wait`, D `--fail`), tên trên thư mục, logo agent 14, `+N` (và `−N` khi có), nút icon hoàn tác 24 px (bấm lần hai mới hoàn tác). Đáy: thẻ đồng bộ (icon nhánh, tên nhánh, `→ upstream`, `↑a ↓b` mono, Push / Create PR hoặc Open PR chia đôi).
- Lệch board, giữ hành vi thật: app không có stage/unstage/stash (diff so với tree "đã nhận", commit `--only` các tệp đã chọn) nên không có nhóm Staged/Changes, các nút Stage/Unstage/Stash và thẻ Stashes; thẻ commit nằm trên danh sách tệp thay vì ở đáy (người dùng yêu cầu: luôn thấy mà không phải cuộn); nút Generate là `Viết bằng agent`: agent của cuộc trò chuyện đọc diff các tệp đã chọn ở chế độ chỉ đọc và điền ô; cạnh nút là nút nhỏ (logo agent viết + mũi tên) mở menu `rv-writer-menu` để đổi agent viết (bốn agent, đánh dấu agent của cuộc trò chuyện, ghi chú tốn token), mặc định ô vẫn là dòng đầu của yêu cầu; không có menu phụ cạnh nút Commit; khung diff bên phải của board là tab tệp/diff của panel (bấm tên tệp để mở), không nằm trong tab Thay đổi; bản nháp có thêm Bỏ bản nháp / Áp vào thư mục trên thẻ đầu và không có ô chọn.

### 6.11 Lớp phủ (T4.1)

- **Mở nhanh ⌘P / Tìm kiếm ⌘K** (board `QuickOpen`, `Search`, `.qo`): bo 14, `--shadow-pop`, đầu có icon kính lúp, ô chữ 15 px con trỏ accent, `esc` (⌘P) hoặc nhóm lọc All / Chats / Files (⌘K). Hàng 32 px đệm 7/10, chọn bằng `--accent-soft`. Tệp: huy hiệu loại 2 chữ mono (TS/JS xanh `--run`, RS đỏ `--fail`, HTML/CSS hổ phách, còn lại trung tính), tên với phần đã gõ in đậm, thư mục mono mờ. ⌘K nhóm nhãn CAPS Chats rồi Files; cuộc trò chuyện có logo 18, tiêu đề + `dự án · giờ`, chấm trạng thái. Chân: phím `↑↓ move`, `⏎ open` (`esc close` ở ⌘K), bên phải `dự án · N files` (⌘P) hoặc phím tắt.
- Lệch board, giữ hành vi thật: không tìm trong nội dung tin nhắn (nhóm "In messages" và lọc Messages không có), không có nhóm Actions "New chat about …"; không có `⌘⏎ open to the side` (tệp luôn mở trong panel phải); không đánh dấu M/Recent bên phải tệp.
- **Xác nhận** (board `ConfirmDelete`, `tg-confirm-dialog` ở gốc app, `ConfirmService.ask(spec, from)`, CSS `cd-`): hộp 420 px giữa màn, bo 14, `--shadow-pop`, vào bằng mờ + trượt 6 px (`--t-base`, `--ease-decel`; tắt theo `[data-motion='off']` và reduced motion). Ô icon 36 nền `--fail-bg` (thùng rác hoặc hoàn tác), tiêu đề 16 px, mô tả 13 px, hộp liệt kê mono (tên · giá trị; `gone` màu `--fail`, `diff` màu `--done`), ghi chú 12 px, Cancel rồi nút danger. Focus vào Cancel, Tab quanh hai nút, Esc huỷ, lỗi hiện trong hộp và hộp không đóng; đóng thì focus về nút đã mở. Dùng cho Xoá cuộc trò chuyện (thanh bên và menu `…`: mỗi phiên agent với số lượt và chi phí, bản nháp "removed"), Hoàn tác tất cả và Bỏ bản nháp ở tab Thay đổi.
- Lệch board: hoàn tác một tệp vẫn là bấm hai lần ngay trên hàng (nhanh hơn một hộp thoại cho một tệp).
- **Pull request** (board `GitMenus`, thẻ "Open pull request", `.sc-pr` trong tab Thay đổi): thẻ nổi bo 14 dưới thẻ đồng bộ, tiêu đề 13.5 px, ô tiêu đề và mô tả 12.5 px, ghi chú 11.5 px, chip mono `nhánh → nhánh mặc định`, Cancel và nút tối Create PR; mở ra thì tự cuộn vào tầm nhìn.
- Lệch board, giữ hành vi thật: app không đổi nhánh, không stash, không pull (git của app chỉ commit/push/tạo PR, không bao giờ `--force`), nên không có menu chọn nhánh, hộp Stash và menu Push/Pull; mô tả PR là ô người dùng tự viết (không có câu "Body drafted by Claude"), PR được tạo bằng `gh` rồi mở trên trình duyệt.
- **Thẻ duyệt theo loại** (board `ApprovalEdit`, trong `tg-permission-card`): sửa tệp có khung xem trước (đường dẫn tương đối với thư mục của run, `+N −N`, tối đa 12 dòng xoá rồi thêm trên nền `--del-bg`/`--add-bg`, "… và N dòng nữa"); tool MCP (Claude gọi `mcp__server__tool`) hiện chip server mono + tên tool và khung tham số `khoá: giá trị` (tối đa 8 dòng). Đầu thẻ, thứ tự nút và phím tắt giữ như board `Chat` (§6.4). Mock: yêu cầu có "edit a file"/"sửa tệp" hoặc "mcp" hiện hai biến thể này.
- Lệch board, giữ hành vi thật: đầu thẻ là Tegi theo board `Chat` thay cho dải logo agent; không có số dòng (lõi chỉ có `oldText`/`newText`, không có vị trí) và không có "Step N of the plan"; lệnh bị cấm không thành thẻ: lõi từ chối và agent nhận lý do, chat hiện dòng lỗi (không có thẻ "Blocked command").
- **Thông báo** (board `Notices`): **toast** (`tg-notices` ở gốc app, `NoticesService`, CSS `nt-`) góc dưới phải, rộng 360, bo 11, viền trái 3 px màu trạng thái (`done` xong, `run` gộp về, `wait` gộp có xung đột, `fail` lỗi/kiểm tra hỏng/ngân sách), logo agent 18 (không có agent thì chấm 8 px), tiêu đề 13/600, dòng phụ 12 `--text-2`, link hành động 12.5/600 `--accent-text`. Tự ẩn sau 5 s (`TOAST_MS`), dừng đếm khi rê chuột hay focus, tối đa 4; trượt vào 12 px (`--t-base`, `--ease-decel`). Chỉ phát khi người dùng không đang xem cuộc trò chuyện đó (khác màn chat, khác cuộc trò chuyện, hoặc cửa sổ ẩn): lượt xong/lỗi của run gốc (Review/Open), `delegate_done` (Open mở cửa sổ agent con), `CheckService` báo lỗi (Log ghim log). Dừng vì ngân sách (`BudgetService.notices`) là toast `fail` không tự ẩn, link Budget. **Banner** đầu chat (`tg-chat-banners` trong `AgentPanel`, CSS `bn-`): chấm 8 px, chữ đậm + câu, nút/link, bo 11, nền và viền trộn từ màu tông; bản mới (accent, nút tối), ngân sách ngày rồi tháng ≥ 80 % (`--wait`) hoặc hết (`--fail`), hạn mức gói bị chạm (`--fail`, "Đổi tài khoản" cho Claude/Codex, tự mất khi cửa sổ đặt lại). Đóng banner là ẩn đúng giá trị đó tới hết phiên.
- **Thông báo hệ điều hành** (T1.4, plugin `tauri-plugin-notification`, `AgentBackend.notify`): mỗi toast phát khi cửa sổ ẩn hoặc mất focus cũng gửi lên hệ điều hành (tiêu đề + dòng phụ của toast; xin quyền lần đầu). Toast vẫn ở lại chờ người dùng quay về.
- Lệch board, giữ hành vi thật: thông báo hệ điều hành dùng icon của app, không dùng head Tegi 30 px (macOS luôn dùng icon app, plugin không đổi được), và không có nút hành động; không có toast "Commit message copied · Undo" (app không có thao tác hoàn tác được nào cần toast); toast "finished" không kèm số tệp (lượt xong chưa có diff ở UI); app không tự cập nhật nên banner bản mới mở trang release (**Tải về**) thay cho **Restart**; toast và banner có thêm nút × để đóng (bàn phím và trình đọc màn hình).

### 6.12 Bảng context (vòng % cạnh ô chat)

- Bố cục theo bảng context của Claude Code, không theo board `ContextPerf`: đầu bảng là logo + tên agent + model. Tiếp theo là **Môi trường** (tài khoản kèm nút mở Cài đặt › Tài khoản, dự án, nhánh), rồi **Context** (`N% đã dùng`, `dùng / sức chứa` mono), thanh chồng cao 8 px với khe 2 px.
- Thứ tự dòng: nhóm đang dùng, **Từ lần cập nhật trước** (`--ctx-since`, cắt ra từ Tin nhắn nên không đếm hai lần), vùng đệm tự thu gọn (sọc), còn trống, tool deferred (cột % là "—", không vào thanh). Tên nhóm có danh sách (tool MCP, tệp ghi nhớ) gạch chân chấm, bấm vào mở mục gập tương ứng. Cuối là **Đã thu gọn …**, hạn mức và nút /compact.
- Agent nào báo gì thì hiện nấy: Claude đủ nhóm; agent chỉ báo tổng (Codex, Gemini) có một dòng "Đang dùng" + "Còn trống"; Kiro chỉ có phần trăm và câu ghi chú. "Đã thu gọn" là suy ra ở UI (mức dùng tụt dưới 60 % lần đo trước), không phải tín hiệu từ CLI.
- Màu nhóm là token `--ctx-1`…`--ctx-8` và `--ctx-since` (giống nhau ở hai theme).

### 6.13 Màn bắt đầu (board `NewChat`)

- Trong một dự án: Tegi hero 124 px, dòng CAPS `dự án · nhánh · clean` (hoặc `N tệp chưa commit`, `chưa có commit`, `không phải repo Git`), tiêu đề 34/700 "What should the agents work on?", câu phụ 15 px; composer; hàng 4 thẻ agent (`homeCards`, CSS `nc-`): logo 28, tên ngắn, dòng phụ `model · 62% of 5h` (hạn mức cửa sổ đầu từ `RunsService.limits`, Kiro là `334 / 2,000 credits`, màu theo ngưỡng §2.5), chưa đăng nhập "Needs sign-in", chưa cài "not installed" (bấm mở Cài đặt › Agent); thẻ của agent đang chọn nền `--accent-soft`. Mục **Start from**: Ask about the code (đổi quyền sang Chỉ hỏi), Fix failing tests (điền sẵn yêu cầu), Pipeline: plan → build → review (chế độ theo bước; tên bước lấy từ pipeline đã lưu).
- Composer của cuộc trò chuyện mới có chip **+ Compare with…** (giao song song).
- Lệch board, giữ hành vi thật: không có chip thư mục trong composer (thư mục đã ở dòng CAPS và thanh bên); dòng phụ không có model khi agent chưa báo; "Fix failing tests" ghi "Runs the tests, then fixes what fails." vì lệnh kiểm tra của dự án có thể chưa đặt; mô tả Pipeline đếm bước (một agent có thể làm nhiều bước).

### 6.14 Bảng agent (board `Agents`)

- Tiêu đề **Agents** + câu dẫn; nút lọc dự án (`All projects` + tên từng dự án, nút đang chọn nền `--text`) ở góc phải, chỉ hiện khi có từ hai dự án.
- Dải số liệu hôm nay (`boardKpis`): running, need you (`--wait` khi > 0), done today, spent today, tokens today, số mono 22 px; thẻ Tegi cuối dải khi có run chờ duyệt.
- Bốn cột (`COLUMNS`, `columnOf`): Running `--run`, Needs you `--wait`, Done `--done`, Failed `--fail`; đầu cột chấm 8 px + tên + số. Thẻ bo 12, padding 12, nền `--raised`: logo 20 + tên việc, dòng phụ 12.5 px (`detail`), thanh 3 px `--run` theo kế hoạch khi đang chạy, khung mono `--wait-tint` với lệnh xin duyệt + **Allow once** tối / **Deny**, chân mono thời gian · chi phí.
- Lệch board, giữ hành vi thật: run "ngủ" (nghỉ ≥ 5 phút hoặc nạp lại) nằm ở cột Done, không có cột riêng; thanh chỉ hiện khi agent có kế hoạch (board vẽ cho mọi run đang chạy); Kiro không có chi phí nên chân thẻ ghi "—" thay cho số credit. Cột Done và Failed chỉ hiện 5 thẻ mới nhất, nút viền đứt `ab-more` "Xem thêm N" / "Thu gọn" ở cuối cột (board có ít thẻ; danh sách thật dài ra theo ngày).

### 6.15 Trang dự án (board `ProjectSettings`)

- Đầu trang: ô thư mục 40 px (`--hover`), tên 22/600, dòng mono `đường dẫn · nhánh · Git repo` (nhánh chỉ biết cho thư mục đang mở), nút **Reveal in Finder** (lệnh `reveal_folder`, chỉ thư mục đã mở) và **Remove from list** chữ `--fail` (khoá khi dự án còn cuộc trò chuyện hoặc đang mở, tooltip nói lý do).
- Lưới 2 cột thẻ bo 14 (CSS `hk-`): **Prepare script** (nhãn CAPS Command, ô mono 3 dòng, câu "If it fails…", dòng mono lần chạy cuối `--done`/`--fail`) và **Check after each turn** (công tắc `checkOn` ở đầu thẻ, ô lệnh, ô chọn "Ask the agent to fix failures, up to [N] times", dòng lần kiểm tra cuối kèm "fix sent to <agent>"). Lần chạy cuối do `ProjectStatusService` nhớ (`tg.projectStatus`): script chuẩn bị đọc từ ghi chú `task.noteSetupDone`/`task.setup*` của lõi, kiểm tra do `CheckService` báo.
- Thẻ **Defaults for this project**: Agent, Workspace, Draft base branch (ô chọn, mục đầu "Same as Settings"/"Current branch") lưu ở `ChatDefaultsService.projects` (`tg.projectDefaults`) và áp khi mở cuộc trò chuyện mới trong dự án; MCP servers là nút liệt kê server bật cho dự án, mở Cài đặt › Kết nối.
- Tự lưu (gõ thì sau 0,7 s hoặc khi rời ô), không có nút Save.
- Lệch board, giữ hành vi thật: dòng Agent không chọn model (model chọn trong composer, nhớ theo agent); MCP sửa ở Kết nối (phạm vi dự án của từng server) thay vì chọn ngay ở đây; ngày giờ theo ngôn ngữ của app.

## 7. Linh vật Tegi

**Tegi** = TG + "-i", đọc "Tê-gi". Mèo cam lông xù 3D. Ảnh gốc ở `public/mascot/tegi/` (WebP nền trong suốt):

| Tệp | Cảm xúc | Dùng khi |
|---|---|---|
| `hero.webp` | Vui, đứng thẳng | Màn trống, cuộc trò chuyện mới |
| `wave.webp` | Chào | Lần đầu mở, quay lại sau lâu |
| `cheer.webp` | Hào hứng | Onboarding, xong việc lớn |
| `love.webp` | Hài lòng | Không còn thay đổi nào, mọi thứ đã nhận |
| `think.webp` | Suy nghĩ, nhíu mày | Chờ token đầu, thiếu Git, agent chưa cài |
| `oops.webp` | Lo, mặt buồn | Lỗi, agent bị dừng |
| `sleep.webp` | Ngủ | Phiên rảnh, thư mục không tìm thấy |
| `head.webp` | Đầu tròn 192 px | Avatar nhỏ, thông báo hệ điều hành, dòng trạng thái |

Quy tắc:
1. **Mặt phải khớp trạng thái.** Không dùng mặt cười cho lỗi, không dùng mặt buồn cho thành công.
2. Tegi xuất hiện ở chỗ **app** nói: màn trống, chờ token đầu, thẻ duyệt, toast, onboarding, thanh bên, thông báo. **Không bao giờ** ở trong tin nhắn của agent, không thay tên hay logo agent.
3. **Tối đa một Tegi chuyển động** trên một màn.
4. Kích thước: ≥ 96 px dùng cả thân; 32–95 px dùng `head.webp`; < 32 px chỉ là chấm trạng thái.
5. Chờ token đầu: chỉ hiện sau 1 s, rời đi khi token đầu tiên đến, không lưu vào lịch sử.
6. Có `alt`/`aria-label` qua `t()`; tôn trọng reduced motion (đứng yên).
7. `think.webp` và `oops.webp` là bản sửa mặt từ `hero.webp`; khi có bản 3D vẽ lại cùng tư thế thì thay đúng tên tệp.
8. Trước khi phát hành, chủ repo xác nhận quyền dùng ảnh gốc.

`tg-mascot` (`shared/ui/mascot.ts`) dùng ảnh tĩnh Tegi (`TEGI` map pose → ảnh) và chuyển động CSS (`mascot-breathe`, `-tilt`, `-bob`, `-hop`, `-shake`). Dưới 96 px tự dùng `head.webp` với vòng màu theo trạng thái. Pill chờ token đầu dùng head 32 px (board vẽ 28 px; theo quy tắc 4 thì < 32 px chỉ là chấm).

## 8. Theme trong code

Theme là module dùng chung ở `src/theme/` (`styles.scss` chỉ `@use 'theme'`):

| Tệp | Nội dung | Sửa khi |
|---|---|---|
| `_palette.scss` | Map màu `$light`, `$dark`, `$terminal` | Đổi một màu: sửa đúng một dòng ở đây |
| `_build.scss` | Mixin `emit` biến map thành biến CSS, tự sinh `-bg`/`-line`/`-tint` của trạng thái, diff, scrim, bóng | Thêm một loại token dẫn xuất |
| `_tokens.scss` | Chữ, khoảng cách (`--sp-*`), bo góc, cao control, chuyển động | Đổi thang đo |
| `_motion.scss` | Tắt chuyển động theo hệ thống và `[data-motion='off']` | Hiếm khi |

- Thêm một màu mới: thêm khoá vào cả `$light` và `$dark`, rồi thêm tên vào `$seeds` trong `_build.scss`.
- `ThemeService.resolved` chọn `data-theme`: `bisque` (sáng, mặc định) / `kiln` (tối). Giữ hai tên này để không vỡ Monaco và test.
- Mọi màu trong CSS đi qua biến; không viết hex trong component hay trong `styles.scss`.
- Accent người dùng chọn (`data-accent`) vẫn hoạt động; mặc định `amber` (mục 2.2), chữ trên nền amber dùng `--accent-amber-ink`.
- Nền ảnh (`BackdropService`) vẫn dùng `--surface-bg`/`--surface-panel`.
