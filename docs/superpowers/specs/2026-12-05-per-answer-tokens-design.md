# Dòng token dưới mỗi câu trả lời

Ngày: 2026-12-05 · Quy mô: thay đổi nhỏ

## Vì sao

Dùng Claude qua TG Studio trông như tốn token hơn Desktop/CLI. Đối chiếu transcript (`~/.claude/projects/*.jsonl`) với DB của app cho thấy:

- TG Studio ghi token đúng (run `89e3e16e` khớp từng token). Tính trên mỗi lần gọi model, TG Studio không nặng hơn CLI.
- 97–98% con số là **phần đọc lại cache**: mỗi lần gọi tool, model đọc lại toàn bộ ngữ cảnh. Desktop/CLI cũng vậy nhưng không hiện ra.
- Dòng dưới câu trả lời hiện `↑ <input + đọc cache>`, dòng trạng thái hiện `↑ <input + ghi cache + đọc cache>`. Cả hai làm số ↑ phình hàng chục lần so với phần thật sự được xử lý mới.
- Hạn mức gói là của cả tài khoản, chưa có cách biết một câu trả lời tốn bao nhiêu %.

Người dùng muốn nhìn một dòng là biết câu đó tốn gì, và tự so được với Desktop.

## Mục tiêu

Dưới mỗi câu trả lời, và trên dòng trạng thái lúc đang chạy:

```
1m 12s · ↑ 165k · ↓ 41k · 8,3M token · 3%
```

| Phần | Nghĩa |
|---|---|
| `↑` | input mới: `inputTokens` theo quy ước usage (input + ghi cache, không gồm đọc cache) |
| `↓` | output |
| `token` | tổng: input mới + đọc cache + output |
| `%` | hạn mức gói câu này đã dùng, chỉ con số, không ghi "5h" |

- **Bỏ chi phí `$`** khỏi dòng này (màn Sử dụng và chi phí vẫn giữ).
- Tooltip giữ số chính xác từng phần và nói rõ: phần đọc lại cache là ngữ cảnh gửi lại ở mỗi lần gọi tool, giá khoảng 1/10; `%` là của cả tài khoản, nên dùng Desktop/CLI cùng lúc cũng bị tính vào.

## Không làm

- Không đổi cách lưu usage (`usage_events`, `inputTokens` vẫn gồm ghi cache).
- `%` chỉ cho Claude (có `rate_limit_event` theo từng lần gọi). Codex, Gemini, Kiro không hiện `%`.
- Không sửa chuyện vỡ cache ở câu thứ 2 (dưới 1%, nằm ở phía CLI/server).

## Phản mục tiêu

- `%` sai lệch mà trông chắc chắn. Khi không có số đầu hoặc số cuối thì bỏ `%`, không đoán.
- Dòng dài tới mức xuống dòng trong khung chat hẹp.

## Cách tính `%`

- **Mốc đầu:** lúc câu bắt đầu (event `user`), lấy `utilization` của cửa sổ `five_hour` mới nhất của tài khoản (`RunsService.limits()[agent]`, được cập nhật từ event `limits` và `claude -p /usage` mỗi 5 phút).
- **Số cuối:** `utilization` của event `limits` gần nhất thuộc run này trong câu.
- `% = (cuối − đầu) × 100`, làm tròn. Bằng 0 mà câu có token thì hiện `<1%`.
- Cửa sổ reset giữa câu (`resetsAt` đổi): cộng phần trước reset (`cuối trước reset − đầu`) với phần sau (`cuối sau reset`).
- Claude chỉ báo tới 1% (`0.41`), nên câu ngắn phần lớn là `<1%`. Chấp nhận được.

## Các hướng đã cân nhắc

1. **Tách ↑ thành "mới · đọc lại"** (`↑ 1,2M mới · 47M đọc lại`). Dài và khó đọc. Người dùng chọn hướng 3.
2. **Chỉ hiện token mới.** Gọn nhưng giấu quy mô thật của việc agent làm.
3. **↑ mới · ↓ ra · tổng token · %** (đã chọn). Mỗi số một nghĩa rõ, `%` trả lời thẳng câu "câu này tốn bao nhiêu hạn mức".

## Chỗ sẽ đụng (để người làm tự quyết chi tiết)

- `acp/claude_conn.rs` `count_tokens`: `_tg/progress` tách đọc cache ra trường riêng, `inputTokens` không còn gồm đọc cache. Kèm test.
- `core/protocol.ts` `LiveTokens`: thêm trường đọc cache, khớp Rust.
- `features/chat/conversation/chat-turn.ts` `answerStat`, `features/chat/dock/live-status.ts` `liveTokens`: định dạng mới, bỏ `cost`.
- `services/runs/run-events.ts`, `run.ts` `TurnStat`: giữ mốc đầu và số cuối của `%` cho từng câu. Hiện event `limits` bị `RunsService.apply` xử lý trước `upsert` và không vào run, cần đưa thêm vào câu đang chạy của run đó.
- Khoá i18n `conversation.turnStatTitle` (và khoá mới cho tooltip `%`) ở `vi` và `en`.
- `docs/internals.md` mục "Dòng chat".

## Để người làm quyết

- `%` có sống qua lần mở lại lịch sử không: theo đúng vòng đời các số khác của `TurnStat` hiện nay.
- Định dạng số (`8,3M`) theo `fmtTokens` sẵn có.
