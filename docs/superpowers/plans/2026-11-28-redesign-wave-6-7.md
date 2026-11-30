# Thiết kế lại · Đợt 6 (song ngữ UI) và Đợt 7 (song ngữ lỗi lõi) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mọi chữ trên UI có hai bản Tiếng Việt và English, đổi ngay trong Cài đặt › Chung mà không tải lại (Đợt 6). Lỗi từ lõi Rust đến UI dưới dạng mã lỗi + tham số để UI dịch, vẫn giữ câu tiếng Việt cho log, CLI và tg-bridge (Đợt 7).

**Architecture:**
- Đợt 6:
  - Tự viết, không dùng Angular i18n (`@angular/localize` cần build một bản cho mỗi ngôn ngữ và không đổi được lúc đang chạy). Không thư viện ngoài, không tải gì lúc chạy, nên không đụng CSP.
  - `src/app/i18n/translate.ts` giữ signal `lang` ở cấp module và hàm thuần `t(key, params?)`, `locale()`. Hàm thuần dùng được cả trong component, `computed` và hàm tiện ích như `errorText`, `limitView`. `I18nService` chỉ lo lựa chọn (`tg.lang`), dò ngôn ngữ hệ thống và đặt `<html lang>`.
  - Không dùng pipe: pipe thuần được nhớ theo input nên không chạy lại khi `lang` đổi; pipe impure chạy mỗi lần kiểm tra. Template gọi thẳng `t('…')`: hàm đọc signal `lang`, nên Angular (zoneless) tự vẽ lại khi đổi ngôn ngữ.
  - Từ điển chia theo vùng: `src/app/i18n/vi/<vùng>.ts` là nguồn chuẩn, `src/app/i18n/en/<vùng>.ts` có kiểu `Record<keyof typeof vi<Vùng>, string>`, nên thiếu khoá ở `en` là lỗi TypeScript. Task 1 tạo sẵn tệp rỗng cho mọi vùng, nên các task song song không đụng chung tệp nào.
  - Số và ngày: `locale()` (`vi-VN` | `en-US`) thay cho `'vi-VN'` viết cứng, qua `fmtNumber`, `fmtDate`, `fmtTime` trong `shared/utils/format.ts`.
- Đợt 7:
  - `AppError { code, params, message }` trong `src-tauri/src/error.rs`. Mọi lệnh Tauri trả `Result<T, AppError>`. `message` vẫn là câu tiếng Việt hiện có (log, `eprintln!`, gói Chẩn đoán dùng).
  - `From<String>` cho `AppError` (mã `unknown`) giúp đổi dần: đổi chữ ký lệnh trước, rồi từng module đổi chỗ tạo lỗi sang `app_err!`.
  - `errorText(e)` ở UI tra `err.<code>` trong từ điển, rơi về `message` nếu chưa có khoá hoặc mã là `unknown`.

**Tech Stack:** Angular 22 signals (zoneless), Vitest, Node script, Rust (serde, serde_json).

**Spec:** `docs/superpowers/specs/2026-11-28-redesign-design.md` (mục 2, 3, 5.7, 5.10, 6, 7). Bản mẫu: `docs/mockups/2026-11-28-redesign/index.html` (từ điển `vi`/`en` dạng khoá `'st.title'`, `'l.lang'`…). Cần Đợt 2–4 đã gộp: mục Cài đặt › Chung có từ Đợt 2, và Đợt 2–4 đổi nhiều tệp sẽ phải chuyển chữ ở đây.

## Khảo sát (2026-11-30, trước Đợt 2–4)

- 88 tệp `.ts` trong `src/app` (không tính spec) có chữ tiếng Việt; 44 spec có chữ tiếng Việt. Template đều inline, không có tệp `.html` nào có chữ.
- Nhiều nhất: `core/mock/mock-backend.ts` (87 dòng), `changes/diff-viewer.ts` (41), `chat/chat.state.ts` (33), `layout/thread-list.ts` (32), `compare/compare.ts` (26), `composer/composer.ts` (25).
- `'vi-VN'` viết cứng ở 8 tệp: `chat/plan/plan-tab.ts`, `chat/conversation/chat-turn.ts`, `usage/usage-panel.ts`, `usage/usage.state.ts`, `workbench/terminal.ts`, `workbench/log-sections.ts`, `services/usage/limits.ts`, `services/app/version.service.ts`. `toLocaleLowerCase('vi')` ở `log-sections.ts` và `usage-report.ts` chỉ để tìm kiếm, giữ nguyên.
- Rust: 71 lệnh Tauri, 67 trả `Result<_, String>`, nằm ở 22 tệp (nhiều nhất `tasks/changes.rs` 10, `usage/ledger.rs` 7, `tasks/mod.rs` 6). Khoảng 354 dòng `Err(`/`format!`/`map_err` có chữ tiếng Việt (gồm cả test), 777 dòng có chuỗi tiếng Việt (gồm mô tả tool tg-bridge, ghi chú cho agent, test). Chưa có kiểu lỗi chung, chỉ `RpcError`/`TransportError` trong `acp/transport.rs`.
- Lỗi đến UI qua `invoke` (promise bị từ chối với chuỗi) rồi `errorText(e)` (62 chỗ gọi). Ba chỗ UI so chữ của lỗi:
  - `chat.state.ts`: `includes('bản nháp tạm')` (`tasks/session.rs:99`) và `includes('đã đóng')` (`tasks/headless.rs:43`, `tasks/mod.rs:853`).
  - `runs.service.ts`: `startsWith('Đã xoá cuộc trò chuyện')` (`tasks/cleanup.rs:71`).
- Lõi còn tự viết ghi chú lên event `stderr` (`TaskSession::note`, `tasks/mod.rs` dòng ~200, ~263, ~808, ~826).

## Global Constraints

- Không dịch (để nguyên chữ hiện có, đánh dấu `// i18n: agent` cuối dòng để script bỏ qua):
  - Chữ gửi cho agent: `recapOf` (`services/runs/run.ts`), `fixMessage` (`check.service.ts`), `delegateMessage` (`handoff-cards.ts`), `suggestMessage` (`compare.ts`), tin "Làm luôn" trong `chat.state.ts`, lời nhắc của pipeline.
  - Phía Rust: mô tả tool và kết quả tool của tg-bridge (`integrations/bridge.rs`, `tasks/bridge_env.rs`), recap, mọi chuỗi đi vào prompt.
  - Tên tool, tên lệnh, đường dẫn, log gốc của CLI, dữ liệu mẫu trong `core/mock/mock-fixtures.ts`.
- Nhãn agent (`AGENT_META[a].name`: Claude, Codex…) và tên theme (Kiln, Bisque, Ember…) giữ nguyên ở cả hai ngôn ngữ.
- `localStorage['tg.lang']` = `system` | `vi` | `en`, mặc định `vi`. Lý do: người dùng hiện tại quen tiếng Việt, máy macOS của họ có thể để tiếng Anh; và 44 spec đang kiểm chữ tiếng Việt chạy tiếp không phải sửa. `system`: `navigator.language` bắt đầu bằng `vi` thì `vi`, còn lại `en`.
- `<html lang>` theo ngôn ngữ đang dùng (`src/index.html` đặt sẵn `lang="vi"`).
- Khoá: `<vùng>.<tên>` bằng camelCase, như bản mẫu (`settings.langTitle`, `composer.send`). Lỗi lõi: `err.<module>.<tên>`, Rust gửi mã không có `err.`.
- Tham số: `{name}`. Số nhiều cho tiếng Anh: `{n, plural, one {# file} other {# files}}` (chỉ `one`/`other`, `#` là số đã định dạng theo `locale()`). Bản `vi` không cần dạng số nhiều.
- Dịch cả `title`, `aria-label`, `placeholder`, chữ trong `confirm()`.
- Trước khi xong mỗi task: `npm run build`, `npm test -- --watch=false`, `npm run check:i18n -- <thư mục của task>`; task Rust thêm `(cd src-tauri && cargo test)`.

## Review Focus

1. **Đổi ngôn ngữ khi app đang mở:** mọi chữ đổi ngay, kể cả dòng UI tự tạo đã có trong chat (`RunsService.note`, dòng giao việc), không cần tải lại hay mở lại cuộc trò chuyện. Test ở Task 1 và trong mỗi task chuyển chữ.
2. **Thiếu khoá ở `en`:** TypeScript báo lỗi lúc build; tham số `{x}` lệch giữa `vi` và `en` thì `i18n.spec.ts` bắt. Mã lỗi Rust không có khoá thì `check:i18n` báo. Test ở Task 1 và Task 8.
3. **Lỗi Rust chưa có mã:** vẫn hiện `message` tiếng Việt như hôm nay, không hiện `[object Object]` hay tên khoá. Test ở Task 8.
4. **Ba chỗ UI so chữ của lỗi** (`bản nháp tạm`, `đã đóng`, `Đã xoá cuộc trò chuyện`) chuyển sang so mã. Nếu đổi chữ mà quên chỗ so, phiên Chỉ hỏi không mở được phiên mới và xoá cuộc trò chuyện hiện lại lịch sử đã xoá. Test ở Task 8.
5. **Ngày và số đổi theo ngôn ngữ:** `1.234,5` / `1,234.5`, giờ trong Log và Chi phí, hạn mức Kiro `334,17 / 2.000`. Test ở Task 2.
6. **Không dịch nhầm chữ gửi agent:** recap, `fixMessage`, tin "Làm luôn", mô tả tool tg-bridge giữ nguyên tiếng Việt dù UI ở `en`. Test ở Task 5 và Task 6.

---

## Đợt 6 · Song ngữ UI

### Task 1: Nền song ngữ

**Files:**
- Create:
  - `src/app/i18n/translate.ts` (signal `lang`, `t`, `locale`, `setLang`)
  - `src/app/i18n/vi/{common,shell,chat,conversation,code,usage,settings,board,connections}.ts`, `src/app/i18n/en/` cùng tên. Mỗi tệp khởi đầu gần rỗng; `common` có sẵn các chữ dùng nhiều (Lưu, Huỷ, Đóng, Xoá, Thử lại, Đang tải…).
  - `src/app/i18n/vi/index.ts`, `src/app/i18n/en/index.ts` (gộp các vùng; chỉ task này sửa)
  - `src/app/services/app/i18n.service.ts`, `src/app/i18n/i18n.spec.ts`, `src/app/services/app/i18n.service.spec.ts`
  - `scripts/check-i18n.mjs`
- Modify: `package.json` (`"check:i18n": "node scripts/check-i18n.mjs"`), `src/index.html` (`lang="vi"`), `src/app/app.ts` (inject `I18nService`), `src/app/features/settings/settings.ts` (mục Chung: Theo hệ thống / Tiếng Việt / English), `src/app/features/settings/settings.spec.ts`

**Interfaces:**
- Produces:

```ts
// src/app/i18n/vi/chat.ts
export const chat = { 'composer.send': 'Gửi', /* … */ } as const;
// src/app/i18n/en/chat.ts
import type { chat as vi } from '../vi/chat';
export const chat: Record<keyof typeof vi, string> = { 'composer.send': 'Send' };

// src/app/i18n/translate.ts
export type Lang = 'vi' | 'en';
export type I18nKey = keyof typeof viDict;
export type I18nParams = Record<string, string | number>;
export const lang: Signal<Lang>;
export function setLang(l: Lang): void;
/** Translate; unknown key returns the key itself (and console.warn once in dev). */
export function t(key: I18nKey, params?: I18nParams): string;
/** For codes coming from Rust: null when there is no such key. */
export function tryT(key: string, params?: I18nParams): string | null;
export function locale(): 'vi-VN' | 'en-US';

// src/app/services/app/i18n.service.ts
export type LangPref = 'system' | 'vi' | 'en';
@Injectable({ providedIn: 'root' }) export class I18nService {
  readonly pref: WritableSignal<LangPref>;   // tg.lang
  readonly lang: Signal<Lang>;               // pref resolved through navigator.language
}
```

- Component dùng `protected readonly t = t;` rồi `{{ t('composer.send') }}`, `[attr.aria-label]="t('…')"`.
- `check-i18n.mjs [thư mục…]`:
  - Quét `src/app/**/*.ts` (hoặc các thư mục được truyền), bỏ `*.spec.ts`, `src/app/i18n/**`, `src/app/core/mock/**`.
  - Bỏ dòng có `// i18n: agent`, rồi bỏ comment, rồi báo mọi dòng còn ký tự có dấu tiếng Việt (`[À-ỹĐđ]` theo dải Latin Extended Additional và các nguyên âm có dấu), in `tệp:dòng`, thoát mã 1 nếu có.
  - Task 8 thêm phần kiểm mã lỗi Rust.

- [ ] **Step 1: Test** `i18n.spec.ts` và `i18n.service.spec.ts`:
  - `vi` và `en` có cùng tập khoá (kiểm cả lúc chạy, phòng `as any`), không giá trị rỗng
  - mỗi khoá, tập `{tham số}` của `vi` và `en` trùng nhau (bỏ qua phần trong `plural`)
  - `t('common.save')` → `Lưu`; `setLang('en')` → `Save`
  - `t` với `{n, plural, …}`: `n = 1` → `1 file`, `n = 1200` → `1,200 files` ở `en`
  - `tryT('err.khong.co')` → `null`
  - `localStorage['tg.lang'] = 'fr'` → `pref()` là `vi`
  - `pref.set('system')`, `navigator.language = 'en-GB'` → `lang()` là `en`, `<html lang="en">`
  - đổi `pref` → `localStorage['tg.lang']` đổi theo
  - `settings.spec.ts`: mục Chung có ba lựa chọn; bấm English → tiêu đề mục Chung đổi sang tiếng Anh ngay, không tạo lại component
- [ ] **Step 2:** `npm test -- --watch=false --include src/app/i18n/i18n.spec.ts`. Kết quả mong đợi: FAIL.
- [ ] **Step 3:** Cài đặt.
  - `I18nService` theo mẫu `ThemeService`: đọc localStorage một lần, giá trị lạ thì mặc định, `effect` ghi localStorage, gọi `setLang` và đặt `document.documentElement.lang`. Không cần nghe sự kiện đổi ngôn ngữ của hệ thống.
  - Chữ của chính mục Chung và tiêu đề các mục Cài đặt đi qua `t()` ngay trong task này (vùng `settings`).
  - Viết `check-i18n.mjs`. Chạy toàn repo lúc này sẽ còn nhiều lỗi, đúng như mong đợi; chỉ `src/app/i18n` và `scripts` phải sạch.
- [ ] **Step 4:** Chạy test. Kết quả mong đợi: PASS. Chạy `npm run build`.
- [ ] **Step 5:** Commit `feat(i18n): nền song ngữ, chọn ngôn ngữ trong Cài đặt › Chung`.

### Task 2: Số và ngày theo ngôn ngữ

**Files:**
- Modify: `src/app/shared/utils/format.ts`, 8 tệp có `'vi-VN'` (mục Khảo sát)
- Test: `src/app/shared/utils/format.spec.ts` (tạo nếu chưa có), `src/app/services/usage/limits.spec.ts`

**Interfaces:**
- Produces trong `format.ts`:

```ts
export function fmtNumber(n: number, opts?: Intl.NumberFormatOptions): string;   // Intl.NumberFormat(locale(), opts)
export function fmtDate(ms: number, opts: Intl.DateTimeFormatOptions): string;    // Intl.DateTimeFormat(locale(), opts)
export function fmtTime(ms: number, seconds?: boolean): string;                   // 2-digit hour:minute[:second]
```

- `fmtTokens`, `fmtUsd`, `fmtDuration`, `fmtBytes`, `fmtCpu` giữ nguyên dạng (k, M, $, MB, s/m là ký hiệu, giống nhau ở hai ngôn ngữ).
- Cache `Intl.*Format` theo `locale + JSON.stringify(opts)` vì Chi phí gọi nhiều lần mỗi lần vẽ.

- [ ] **Step 1: Test:**
  - `fmtNumber(1234.5, { maximumFractionDigits: 2 })`: `vi` → `1.234,5`; `en` → `1,234.5`
  - `fmtTime` cùng một mốc ra cùng giờ:phút ở hai ngôn ngữ, `en` không có `AM`/`PM` (đặt `hourCycle: 'h23'`)
  - `limitView` của Kiro: `vi` → `334,17 / 2.000`; `en` → `334.17 / 2,000`
  - không còn chuỗi `'vi-VN'` trong `src/app` (test đọc nguồn bằng `import.meta.glob` hoặc kiểm bằng `check:i18n`; chọn cách nào chạy được trong Vitest)
- [ ] **Step 2:** Chạy test. Kết quả mong đợi: FAIL.
- [ ] **Step 3:** Thay mọi `toLocaleString('vi-VN', …)`, `new Intl.DateTimeFormat('vi-VN', …)`, `toLocaleTimeString('vi-VN', …)` bằng ba hàm trên. Chỉ đổi phần định dạng, chưa đổi chữ khác trong các tệp này (chữ thuộc task của vùng đó).
- [ ] **Step 4:** Chạy test. Kết quả mong đợi: PASS. Chạy `npm run build`.
- [ ] **Step 5:** Commit `feat(i18n): số và ngày theo ngôn ngữ đang chọn`.

### Task 3–7: Chuyển chữ theo vùng (chạy song song)

Năm task dưới đây không chung tệp nào; mỗi task chỉ sửa các thư mục ghi trong bảng và hai tệp từ điển vùng của mình. Tệp mới do Đợt 2–4 tạo nằm theo thư mục chứa nó.

| Task | Thư mục / tệp | Từ điển |
|---|---|---|
| 3 | `layout/`, `shared/ui/`, `shared/utils/` (trừ `format.ts`, `errors.ts`), `services/app/`, `services/agents/`, `app.ts`, `app.html` | `shell`, `common` |
| 4 | `features/chat/` trừ `conversation/` và `agent-window/`: `composer/`, `dock/`, `home/`, `plan/`, `chat.state.ts`, `agent-panel.ts` | `chat` |
| 5 | `features/chat/conversation/`, `features/chat/agent-window/`, `features/agents/` (làn agent), `services/runs/` | `conversation` |
| 6 | `features/changes/`, `features/compare/`, `features/files/`, `features/editor/`, `features/workbench/` | `code` |
| 7 | `features/usage/`, `features/settings/` (phần còn lại sau Task 1), `features/monitor/`, `features/connections/`, `services/usage/` | `usage`, `settings`, `board`, `connections` |

`common` chỉ Task 3 được sửa. Task khác cần chữ chung mà `common` chưa có thì thêm vào từ điển vùng của mình; Task 9 gom lại sau.

**Interfaces (chung cho Task 3–7):**
- Consumes: `t`, `I18nKey`, `fmtNumber`/`fmtDate`/`fmtTime` (Task 1–2).
- Dòng chat do UI tự tạo (`ConsoleLine` từ `describeLine`, `RunsService.note`, dòng giao việc `delegate`) có thêm trường tuỳ chọn `msg?: { key: I18nKey; params?: I18nParams }`. `text` vẫn là câu tiếng Việt (để tìm kiếm, `logText`, lịch sử). Nơi vẽ dùng `lineText(line)` = `line.msg ? t(line.msg.key, line.msg.params) : line.text`. Trường này do Task 5 thêm vào `run.ts`; Task 6 (Log ở `workbench/`) dùng `lineText` sau khi Task 5 gộp, hoặc tự viết một bản tạm giống hệt rồi đổi sang khi rebase.
- Hàm trả chữ hiển thị (`limitView`, `limitsTitle`, `mascot` lời nói, nhãn trạng thái `pill`) gọi `t()` bên trong, nên vẫn là hàm thuần và vẫn phản ứng theo `lang`.

**Steps (mỗi task):**
- [ ] **Step 1: Test.** Trong spec có sẵn của vùng, thêm một ca: `setLang('en')`, vẽ lại (`fixture.detectChanges()`), một nhãn chính đổi sang tiếng Anh; `afterEach` trả về `vi`. Spec cũ kiểm chữ tiếng Việt giữ nguyên, không xoá assert nào. Riêng:
  - Task 4: tin "Làm luôn" gửi agent vẫn là tiếng Việt khi `lang = 'en'` (Review Focus 6).
  - Task 5: `recapOf` và `fixMessage` không đổi theo `lang`; một dòng `RunsService.note` đã có trong chat đổi chữ khi `setLang('en')` (Review Focus 1).
  - Task 6: `suggestMessage` không đổi theo `lang`; `logText` chép ra theo ngôn ngữ đang chọn.
  - Task 7: nhãn hạn mức và tiêu đề các mục Cài đặt đổi theo `lang`.
- [ ] **Step 2:** `npm run check:i18n -- <thư mục của task>`. Kết quả mong đợi: báo nhiều dòng. Chạy test mới. Kết quả mong đợi: FAIL.
- [ ] **Step 3:** Chuyển từng chữ sang khoá: chữ trong template, `title`, `aria-label`, `placeholder`, `confirm()`, chữ trả từ `computed`. Chữ gửi cho agent thì thêm `// i18n: agent`. Viết bản `en` cùng lúc, câu ngắn, tự nhiên; tham khảo bản mẫu cho các chữ đã có (`st.*`, `l.*`, `c.*`, `chg.*`, `ctx.*`, `b.*`, `a.*`).
- [ ] **Step 4:** `npm run check:i18n -- <thư mục của task>`: không còn dòng nào. Chạy `npm test -- --watch=false` và `npm run build`.
- [ ] **Step 5:** Commit `feat(i18n): chuyển chữ <vùng> sang khoá dịch`.

---

## Đợt 7 · Song ngữ lỗi lõi

### Task 8: `AppError` và đường đi của lỗi

**Files:**
- Create: `src-tauri/src/error.rs`, `src/app/i18n/vi/errors-{workspace,tasks,system,integrations}.ts` và bản `en` cùng tên (gộp vào `index.ts`), `src/app/shared/utils/errors.spec.ts`
- Modify:
  - `src-tauri/src/lib.rs` (`mod error;`, `pub use error::AppError`)
  - chữ ký của 67 lệnh `Result<_, String>` ở 22 tệp: đổi thành `Result<_, AppError>`. Chỉ đổi chữ ký; thân hàm vẫn biên dịch nhờ `From<String>`/`From<&str>`.
  - ba lỗi đang bị UI so chữ: `tasks/session.rs:99` → `task.throwawayReadonly`, `tasks/headless.rs:43,51` và `tasks/mod.rs:853` → `task.sessionClosed`, `tasks/cleanup.rs:71` → `task.deletedCleanupFailed` (tham số `detail`)
  - `src/app/core/protocol.ts` (`AppError`), `src/app/shared/utils/errors.ts` (`errorText`, `errorCode`)
  - `src/app/features/chat/chat.state.ts`, `src/app/services/runs/runs.service.ts`: so `errorCode(e)` thay cho so chữ
  - `src/app/core/mock/mock-backend.ts`: mọi `throw new Error('…')` thành `throw appError(code, message, params)` với mã giống Rust
  - `scripts/check-i18n.mjs`: thêm phần kiểm mã lỗi
- Test: `error.rs` (`#[cfg(test)]`), `errors.spec.ts`, `chat.state.spec.ts`, `runs.service.spec.ts`

**Interfaces:**
- Produces (Rust):

```rust
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    /// "workspace.notOpened"; "unknown" for errors not converted yet.
    pub code: &'static str,
    pub params: serde_json::Map<String, serde_json::Value>,
    /// The Vietnamese sentence used today: logs, eprintln!, diagnostics, CLI.
    pub message: String,
}
impl From<String> for AppError { /* code "unknown", no params */ }
impl From<&str> for AppError { /* same */ }
impl From<AppError> for String { /* message */ }   // helpers still returning String keep compiling
impl std::fmt::Display for AppError { /* message */ }

/// app_err!("workspace.missingDir", "Thư mục không tồn tại: {path}", path = p.display())
/// formats `message` with the named args and stores each one in `params` as a string.
#[macro_export] macro_rules! app_err { … }
```

- Produces (TS):

```ts
// protocol.ts — keep in sync with error.rs
export interface AppError { code: string; params: Record<string, string | number>; message: string }

// shared/utils/errors.ts
/** Translated text of an error; falls back to the core's message when the code has no key. */
export function errorText(e: unknown): string;
/** The core's error code, or null for plain errors and strings. */
export function errorCode(e: unknown): string | null;
/** For the mock backend: an object shaped like the core's error. */
export function appError(code: string, message: string, params?: Record<string, string | number>): AppError;
```

- `errorText`: `Error` → `message`; chuỗi → chính nó; object có `code` và `message` → `tryT('err.' + code, params) ?? message`; còn lại `String(e)`.
- Mã lỗi: `<module>.<tên camelCase>`, module theo thư mục Rust (`workspace`, `task`, `system`, `store`, `agents`, `usage`, `integrations`, `acp`).
- `check:i18n` phần Rust: quét `app_err!("…"` trong `src-tauri/src/**/*.rs`, mỗi mã phải có khoá `err.<mã>` trong `src/app/i18n/vi/errors-*.ts`; và ngược lại, khoá `err.*` không còn mã nào dùng thì báo (khoá thừa).
- `AppError` không dùng cho lỗi trả về agent: `bridge::call_tool` và `ToolEnv` vẫn `Result<_, String>`.

- [ ] **Step 1: Test.**
  - Rust (`error.rs`): `serde_json::to_value(app_err!("workspace.missingDir", "Thư mục không tồn tại: {path}", path = "/x"))` == `{"code":"workspace.missingDir","params":{"path":"/x"},"message":"Thư mục không tồn tại: /x"}`; `AppError::from("Lỗi".to_string())` có `code == "unknown"`; `String::from(err) == err.message`.
  - `errors.spec.ts`:
    - `{code:'task.sessionClosed', params:{}, message:'Phiên này đã đóng.'}` ở `en` → câu tiếng Anh
    - mã chưa có khoá → `message`
    - `code: 'unknown'` → `message`
    - chuỗi thuần → chính nó; `new Error('x')` → `x`; không bao giờ ra `[object Object]`
  - `chat.state.spec.ts`: `setApproval` từ chối với `appError('task.throwawayReadonly', …)` ở `lang = 'en'` → mở phiên mới như hôm nay.
  - `runs.service.spec.ts`: `deleteRuns` từ chối với `task.deletedCleanupFailed` → run vẫn bị bỏ khỏi danh sách; mã khác → run quay lại.
- [ ] **Step 2:** `(cd src-tauri && cargo test error)` và `npm test -- --watch=false --include src/app/shared/utils/errors.spec.ts`. Kết quả mong đợi: FAIL.
- [ ] **Step 3:** Cài đặt.
  - Đổi chữ ký 22 tệp lệnh. Nếu một lệnh `?` trên `Result<_, RpcError>` hay kiểu khác chưa có `From`, thêm `.map_err(|e| e.to_string())` như hiện có, không thêm `From` cho kiểu lạ.
  - Test Rust cũ so chữ của ba lỗi trên (`headless.rs:496…`, `session.rs:852`) đổi sang so `code`.
- [ ] **Step 4:** Chạy test. Kết quả mong đợi: PASS. Chạy `(cd src-tauri && cargo test)`, `npm test -- --watch=false`, `npm run build`, `npm run check:i18n` (phần Rust sạch; phần TS sạch nếu Đợt 6 đã gộp).
- [ ] **Step 5:** Commit `feat(errors): lỗi lõi có mã và tham số, UI dịch theo mã`.

### Task 9–12: Gắn mã cho lỗi theo module Rust (chạy song song)

Mỗi task chỉ sửa tệp Rust trong cột 2 và đúng một cặp tệp từ điển lỗi. Không task nào sửa `error.rs`, `lib.rs`, `protocol.ts`, `errors.ts`.

| Task | Module Rust | Từ điển |
|---|---|---|
| 9 | `workspace/` (`project`, `files`, `diff`, `worktree`, `compose`, `sync`, `hooks`) | `errors-workspace` |
| 10 | `tasks/` trừ `bridge_env.rs` (`mod`, `session`, `headless`, `changes`, `cleanup`, `warm`, `delegate`), `acp/` (lỗi mở phiên và gửi tin đi lên `start_task`/`send_message`) | `errors-tasks` |
| 11 | `system/` (`terminal`, `attachments`, `resources`, `env`, `diagnostics`, `version`), `store/`, `usage/`, `agents/` | `errors-system` |
| 12 | `integrations/` trừ `bridge.rs` (`mcp`, `skills`, `policy`) | `errors-integrations` |

**Steps (mỗi task):**
- [ ] **Step 1: Test.** Với mỗi lệnh Tauri của module, ít nhất một ca lỗi tiêu biểu kiểm `err.code` (không kiểm `message`). Test cũ đang so chữ lỗi: đổi sang so `code`, giữ một ca so `message` để chắc câu tiếng Việt không đổi.
- [ ] **Step 2:** `(cd src-tauri && cargo test <module>)`. Kết quả mong đợi: FAIL. `npm run check:i18n`: báo mã thiếu khoá sau khi viết `app_err!`.
- [ ] **Step 3:** Cài đặt.
  - Đổi hàm trong module từ `Result<_, String>` sang `Result<_, AppError>` từ lệnh Tauri đi xuống, để `?` không đi qua `String` và làm mất mã.
  - Mỗi `Err(format!(…))` / `Err("…".into())` / `.map_err(|e| format!(…))` đi tới UI thành `app_err!`. Giữ nguyên câu tiếng Việt làm `message`.
  - Lỗi gửi cho agent (qua tg-bridge) và chữ in ra `eprintln!` không đổi.
  - Viết khoá `err.<mã>` cho cả `vi` (chép câu cũ, `{x}` thay cho phần chèn) và `en`.
  - Mock: lỗi tương ứng trong `mock-backend.ts` dùng cùng mã. Chỉ sửa các hàm mock của lệnh thuộc module này; nếu đụng cùng dòng với task khác thì để lúc rebase.
- [ ] **Step 4:** `(cd src-tauri && cargo test)`, `npm run check:i18n`, `npm test -- --watch=false`, `npm run build`.
- [ ] **Step 5:** Commit `feat(errors): mã lỗi cho <module>`.

### Task 13: Ghi chú của lõi trên event và dọn cuối

**Files:**
- Modify: `src-tauri/src/tasks/session.rs` (`note`), `src-tauri/src/tasks/mod.rs` (các event `stderr` lõi tự viết), `src/app/features/chat/conversation/describe-line.ts`, `src/app/i18n/vi/common.ts` + `en/common.ts` (gom chữ chung bị lặp ở các vùng), `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/user-guide.md`
- Test: `tasks/session.rs` (`#[cfg(test)]`), `describe-line.spec.ts`

**Interfaces:**
- Event `stderr` do lõi tự viết có thêm `data: { code, params }`; `line` vẫn là câu tiếng Việt (lưu SQLite như log gốc). `describeLine` thấy `data.code` có khoá thì đặt `msg` (Task 3–7), nên dòng đổi theo ngôn ngữ. Lịch sử nạp lại chỉ đổi nếu `store` lưu `data` của dòng; nếu không thì hiện `line` như hôm nay, không thêm cột mới.

- [ ] **Step 1: Test:** `TaskSession::note` với mã → event có `data.code`; `describeLine` với `data.code` → `lineText` ra tiếng Anh khi `lang = 'en'`; không có `data` → như cũ.
- [ ] **Step 2:** Chạy test. Kết quả mong đợi: FAIL.
- [ ] **Step 3:** Cài đặt. Gom khoá trùng nghĩa giữa các vùng về `common` (giữ khoá cũ nếu ngữ cảnh khác nhau).
- [ ] **Step 4:** `npm run check:i18n` toàn repo: sạch. `(cd src-tauri && cargo test)`, `npm test -- --watch=false`, `npm run build`.
  - Mở `npm start`: đổi English ở Cài đặt › Chung khi đang có cuộc trò chuyện chạy; mở thư mục `…/missing` (mock báo lỗi) → lỗi tiếng Anh.
  - Chụp Playwright: chat, Thay đổi, Chi phí, Cài đặt ở cả hai ngôn ngữ; kiểm chữ tiếng Anh không tràn nút (tiếng Anh thường dài hơn ở nút ngắn, tiếng Việt dài hơn ở câu mô tả).
- [ ] **Step 5:** Cập nhật `CLAUDE.md`:
  - cấu trúc thư mục thêm `i18n/`
  - mục mới **Song ngữ**: `t()`, khoá theo vùng, `// i18n: agent`, `check:i18n`
  - mục **Giao diện**: thay câu "Chuỗi hiển thị … viết bằng tiếng Việt" bằng "Chuỗi hiển thị đi qua `t()`; lỗi lõi dùng `app_err!`"

  Ghi `AppError` vào `docs/ARCHITECTURE.md`. Thêm cách đổi ngôn ngữ vào `docs/user-guide.md`. Commit `feat(i18n): ghi chú lõi song ngữ, tài liệu`.

---

## Thứ tự chạy

- Bắt đầu sau khi Đợt 2–4 đã gộp vào `main`.
- Đợt 6:
  - Task 1 → Task 2 tuần tự.
  - Task 3–7 song song, mỗi task một worktree. Gộp Task 5 trước Task 6 (Task 6 dùng `lineText`). Thứ tự khác tuỳ ý: không chung tệp, chỉ có thể xung đột ở `src/styles.scss` nếu nút phải nới cho chữ tiếng Anh, và ở `mock-backend.ts` (Task 3–7 không cần sửa tệp này).
- Đợt 7:
  - Task 8 chạy được ngay sau Task 1 (cần `tryT`), song song với Task 2–7. Nó sửa `chat.state.ts` và `runs.service.ts`, cũng là tệp của Task 4 và Task 5: chạy Task 8 trước hai task đó, hoặc rebase chúng sau.
  - Task 9–12 song song sau Task 8; chỉ có thể xung đột ở `mock-backend.ts`, giải lúc rebase.
  - Task 13 cuối cùng, sau khi mọi task trên đã gộp.
