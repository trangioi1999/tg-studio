---
name: tg-design
description: Design system v2 của TG Studio (màu, chữ, chuyển động, linh vật Tegi, terminal, usage). Dùng TRƯỚC khi sửa bất kỳ UI nào trong src/app hoặc src/styles.scss, khi thêm màn/thành phần mới, khi chọn màu biểu đồ, khi đặt linh vật Tegi, hoặc khi làm task trong docs/superpowers/plans/2026-12-03-design-v2.md.
---

# TG Studio · Design system v2

Quy tắc đầy đủ: `docs/06-design-system.md`. Board tham chiếu: `docs/design/boards/` (đọc `docs/design/README.md` để biết cách đọc). Kế hoạch: `docs/superpowers/plans/2026-12-03-design-v2.md`.

## Trước khi sửa UI

1. Tìm board của màn đó trong `docs/design/README.md`, đọc phần thân và `renderVals()` để lấy nhãn, số liệu, biến thể.
2. Đọc mục tương ứng trong `docs/06-design-system.md`.
3. Nếu đang làm task trong plan: làm đúng phạm vi task, đánh dấu tiêu chí "Xong khi".

## Luật không được phá

- **Màu:** chỉ dùng biến CSS. Mọi giá trị màu nằm ở `src/theme/_palette.scss` (một map cho sáng, một cho tối, terminal một map cho mỗi theme); không viết hex ở `src/styles.scss` hay component. Token dẫn xuất (`-bg`, `-line`, `-tint`) do `src/theme/_build.scss` sinh, đừng khai báo tay. Màu rực chỉ cho trạng thái (`--run`, `--wait`, `--done`, `--fail`) và agent. Accent hổ phách cho nút chính, focus, chọn; không dùng để báo trạng thái.
- **Trạng thái** luôn có chữ hoặc biểu tượng kèm màu.
- **Agent** nhận diện bằng logo (`tg-agent-avatar`). Biểu đồ dùng `AGENT_META[a].chart`: Claude `#D97757`, Codex `#1F9E89`, Gemini `#4B7BEC`, Kiro `#B75CC2`. Màu mới phải qua bộ kiểm của skill `dataviz`.
- **Hai theme:** mọi thay đổi phải đúng ở cả `bisque` (sáng, mặc định) và `kiln` (tối). Terminal, log và editor theo theme (`docs/06` §6.1).
- **Chữ:** Figtree cho UI, JetBrains Mono cho code và số (`tabular-nums`). Font đóng gói cục bộ; không tải từ mạng (CSP).
- **Khoảng cách** theo lưới 4 px; bo góc 6/8/10/14/18; vùng bấm ≥ 32 px; icon 16 px nét 1.7.
- **Chuyển động:** dùng `--t-instant/quick/base/slow` và `--ease-standard/decel/accel/spring`. Chỉ animate `transform`/`opacity`. Luôn dừng được bởi `prefers-reduced-motion` và `[data-motion]`.
- **Ngưỡng hạn mức:** ≥ 60 % `--wait`, ≥ 80 % `--fail`, cả thanh và con số.

## Tegi (linh vật)

- Ảnh: `public/mascot/tegi/{hero,wave,cheer,love,think,oops,sleep,head}.webp`.
- Mặt **phải khớp trạng thái**: lỗi → `oops`, chờ/suy nghĩ/thiếu thứ gì → `think`, rảnh → `sleep`, xong → `cheer`/`love`, chào → `wave`, màn trống → `hero`.
- Chỉ ở chỗ **app** nói (màn trống, chờ token đầu, thẻ duyệt, toast, onboarding, thanh bên, thông báo). Không bao giờ trong tin nhắn của agent, không thay tên/logo agent.
- Tối đa một Tegi chuyển động trên một màn. ≥ 96 px: cả thân; 32–95 px: `head.webp`; < 32 px: chấm.
- Chờ token đầu: hiện sau 1 s, rời khi token đầu đến, không lưu lịch sử.
- `aria-label` qua `t()`.

## Quy ước repo vẫn áp dụng

- CSS của component chỉ ở `src/styles.scss` (theme ở `src/theme/`); đặt tiền tố class riêng cho màn mới (ví dụ `ab-`, `st-`, `nw-`).
- Chữ hiển thị qua `t()` với khoá ở cả `vi` và `en`; chạy `npm run check:i18n`.
- Gọi lõi qua `AgentBackend`; thêm phương thức thì cài ở cả `TauriBackend` và `MockBackend`.
- Xong việc: `npm run build`, `npm test -- --watch=false`, `(cd src-tauri && cargo test)` nếu đụng Rust.

## Khi board và code lệch

Board là ảnh chụp; `docs/06-design-system.md` là nguồn chuẩn. Nếu cách app thật chạy khiến board sai (ví dụ dữ liệu không có), giữ hành vi thật, sửa `06` trong cùng commit và nói rõ trong commit message.
