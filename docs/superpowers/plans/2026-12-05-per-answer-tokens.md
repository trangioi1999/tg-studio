# Dòng token dưới mỗi câu trả lời: kế hoạch thực hiện

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dưới mỗi câu trả lời và trên dòng trạng thái hiện `↑ <input mới> · ↓ <output> · <tổng> token · <n>%`, bỏ `$`.

**Architecture:** Lõi tách phần đọc cache khỏi `inputTokens` của `_tg/progress`. UI giữ thêm, cho từng câu, mốc hạn mức `five_hour` lúc bắt đầu và số cuối từ event `limits` của run, rồi định dạng lại một dòng.

**Tech Stack:** Rust (Tauri 2), Angular 22 signals, Vitest, cargo test.

**Spec:** `docs/superpowers/specs/2026-12-05-per-answer-tokens-design.md`

## Global Constraints

- `inputTokens` luôn không gồm phần đọc cache (quy ước usage của dự án); `↑` = `inputTokens`.
- Chữ hiển thị qua `t()`, khoá ở cả `vi` và `en`; `protocol.ts` khớp Rust (camelCase).
- `%` chỉ khi có cả mốc đầu và số cuối; bằng 0 mà câu có token thì `<1%`; không ghi "5h".
- Không còn `$` trên dòng này.

## Review Focus

- Chưa có hạn mức nào của tài khoản lúc câu bắt đầu (app vừa mở): không hiện `%`, không lỗi.
- Cửa sổ 5 giờ reset giữa câu (`resetsAt` đổi): `%` cộng hai đoạn, không âm.
- Event `limits` đến khi run đã `idle`: không đổi số của câu đã xong.
- Agent không phải Claude (Codex có `limits` từ tệp phiên): không có `%` trên câu.
- Dòng trạng thái của agent chỉ có ước lượng (`estimated`, `inputTokens` null): vẫn `↓ ~n token` như cũ.

---

### Task 1: Lõi tách phần đọc cache trong `_tg/progress`

**Files:**
- Modify: `src-tauri/src/acp/claude_conn.rs` (`Progress`, `count_tokens`, test `claude_conn_reports_live_tokens`)
- Modify: `src-tauri/src/tasks/session.rs:480-484`
- Test: `src-tauri/src/tasks/tests.rs` (`claude_context_maps_to_event`)

**Interfaces:**
- Produces: event `progress` data `{ inputTokens: number|null, cachedInputTokens?: number, outputTokens: number, estimated: bool }`; `inputTokens` = input + ghi cache, `cachedInputTokens` = đọc cache.

- [ ] Sửa test `claude_conn_reports_live_tokens`: `message_start` usage `{"input_tokens":100,"cache_creation_input_tokens":7,"cache_read_input_tokens":20}` → `_tg/progress` cuối có `inputTokens` 107, `cachedInputTokens` 20, `outputTokens` 12.
- [ ] Sửa `claude_context_maps_to_event`: notification `{"inputTokens":120,"cachedInputTokens":30,"outputTokens":12}` → data `{"inputTokens":120,"cachedInputTokens":30,"outputTokens":12,"estimated":false}`.
- [ ] Chạy `cargo test claude_conn_reports_live_tokens claude_context_maps_to_event`: FAIL.
- [ ] `Progress` thêm `cached: u64`; `count_tokens` cộng `cache_read_input_tokens` vào `cached`, không vào `input`; `session.rs` chuyển tiếp `cachedInputTokens` (chỉ khi có).
- [ ] Chạy lại: PASS.

### Task 2: Mốc và số cuối của `%` cho từng câu

**Files:**
- Create: `src/app/services/runs/quota.ts`, `src/app/services/runs/quota.spec.ts`
- Modify: `src/app/core/protocol.ts` (`LiveTokens`), `src/app/services/runs/run.ts` (`TurnStat`), `src/app/services/runs/run-events.ts` (`progress`, `user`, ctx), `src/app/services/runs/runs.service.ts` (`apply`: `limits`)

**Interfaces:**
- `LiveTokens` thêm `cachedInputTokens?: number | null`.
- `interface TurnQuota { start: number; reset: number | null; carried: number; last: number | null }`; `TurnStat.quota?: TurnQuota | null`.
- `quotaStart(limits: AccountLimits | undefined): TurnQuota | null`: cửa sổ `five_hour`; không có thì null.
- `quotaReading(q: TurnQuota, windows: LimitWindow[]): TurnQuota`: cửa sổ `five_hour`; `resetsAt` khác `q.reset` (cả hai khác null) thì `carried += (last ?? start) − start`, `start = 0`, `reset = resetsAt`; rồi `last = utilization`.
- `quotaPercent(q: TurnQuota | null | undefined): number | null`: `last` null → null; còn lại `max(0, round((carried + last − start) × 100))`.
- `applyEvent` ctx thêm `limits?: AccountLimits`; event `user` đặt `quota: quotaStart(ctx.limits)` cho câu mới (chỉ agent `claude`).
- `RunsService.apply` với `limits`: ngoài cập nhật tài khoản, nếu run `e.runId` đang `running` và câu hiện tại có `quota`, thay bằng `quotaReading`.

- [ ] Viết `quota.spec.ts`: `quotaStart(undefined)` null; start 0.41 → reading 0.44 → `quotaPercent` 3; reading cùng 0.41 → 0; reset (resetsAt đổi) start 0.97, reading 0.99 rồi reading mới 0.02 → 4; `quotaPercent` khi `last` null → null.
- [ ] Viết test trong spec của run-events: `progress` có `cachedInputTokens` vào `run.live`; `user` của run claude với ctx.limits `five_hour` 0.5 → `turnStats[k].quota.start` 0.5; run codex → không có `quota`.
- [ ] Chạy `npm test -- --watch=false --include src/app/services/runs/**`: FAIL.
- [ ] Cài đặt theo Interfaces.
- [ ] Chạy lại: PASS.

### Task 3: Định dạng dòng và bỏ `$`

**Files:**
- Modify: `src/app/features/chat/conversation/chat-turn.ts` (`AnswerStat`, `answerStat`, template, bỏ `cost`), `src/app/features/chat/dock/live-status.ts` (`liveTokens`), `src/app/features/chat/conversation/tool-step.spec.ts`
- Modify: `src/app/i18n/vi/conversation.ts`, `src/app/i18n/en/conversation.ts`, `docs/internals.md` (mục "Dòng chat")

**Interfaces:**
- `AnswerStat { time: string | null; tokens: string | null; quota: string | null; title: string }`.
- `liveTokens(n: LiveTokens, quota?: TurnQuota | null): string`.

- [ ] Sửa test: usage `{inputTokens: 165000, cachedInputTokens: 8100000, outputTokens: 41000}` + quota 3 → `tokens` `'↑ 165k · ↓ 41k · 8.3M token'`, `quota` `'3%'`, không còn `cost`; quota 0 có token → `'<1%'`; không quota → `quota` null; live ước lượng → `'↓ ~40 token'`; live có `cachedInputTokens` → `'↑ 1.2k · ↓ 40 · 3.2k token'`.
- [ ] Chạy test: FAIL.
- [ ] Cài đặt; khoá `conversation.turnStatTitle` thêm phần đọc lại cache rẻ ~1/10; khoá mới `conversation.turnQuotaTitle` (vi/en) nói `%` là của cả tài khoản.
- [ ] Chạy `npm test -- --watch=false`, `npm run build`, `npm run check:i18n`, `(cd src-tauri && cargo test)`: PASS (trừ 2 test `workspace::shadow` hỏng sẵn trên `main`).
