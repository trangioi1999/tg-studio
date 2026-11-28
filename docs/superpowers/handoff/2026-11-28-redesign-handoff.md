# Bàn giao · Thiết kế lại giao diện (2026-11-28)

Đọc tệp này trước, rồi mới đọc spec và plan.

## Tài liệu
- Spec: `docs/superpowers/specs/2026-11-28-redesign-design.md`
- Bản mẫu đã chốt: `docs/mockups/2026-11-28-redesign/index.html`
  - Chạy: `python3 -m http.server 4320` ở gốc repo, rồi mở `/docs/mockups/2026-11-28-redesign/index.html`.
  - Mèo động của Codex nằm ở `pet/` trong cùng thư mục.
- Plan:
  - `docs/superpowers/plans/2026-11-28-redesign-wave-1-5.md` (theme, mèo)
  - `…-wave-2.md` (khung mới)
  - `…-wave-3-4.md` (làn agent, composer và bảng context)

## Tình trạng
| Đợt | Nhánh | Trạng thái |
|---|---|---|
| 1 · Theme | `codex/redesign-theme` (`b6fb62e`) | Codex báo xong Task 1–4: 435 test qua, build qua, check:tokens qua. **Chưa soát, chưa gộp.** |
| 5 · Mèo sprite | `codex/redesign-mascot` (`2d2e9c8`) | Codex báo xong Task 5–6: 439 test qua, build qua. **Chưa soát, chưa chụp Playwright, chưa gộp.** Vẫn dùng `--cat` (đợt 1 đổi thành `--accent`), nên khi gộp sẽ xung đột ở khối `.mascot*` trong `styles.scss`. |
| 2 · Khung mới | — | Có plan. Làm sau khi gộp đợt 1. |
| 3 · Làn agent, 4 · Composer | — | Có plan. Chạy song song được sau đợt 2. |
| 6–7 · Song ngữ | — | Chưa có plan. Làm cuối, vì đụng khoảng 86 tệp `.ts` và 277 chuỗi lỗi Rust. |

Mỗi commit của Codex gộp cả đợt thành một commit, vì sandbox của Codex không ghi được `.git` của worktree.

## Làm tiếp
1. Cho agent soát `codex/redesign-theme` theo plan (Review Focus 1–4). Sửa nếu cần. Cherry-pick vào `claude/gallant-wozniak-f489hn`.
2. Soát `codex/redesign-mascot` (Review Focus 5). Rebase lên nhánh chính, đổi `--cat` thành `--accent` trong khối `.mascot*`. Chụp Playwright các trạng thái của mèo ở `npm start`. Gộp.
3. Giao đợt 2 cho Codex, rồi đợt 3 và 4 song song. Cuối mỗi đợt có một lượt soát.
4. Viết plan đợt 6–7 (song ngữ).

## Ghi chú Codex
- Chạy bằng `codex exec --sandbox workspace-write -C <worktree> "…" < /dev/null`, trong worktree `../tg-studio-wt/<tên>` có symlink `node_modules`.
- Sandbox không mở được cổng: `npm start` và các test tg-bridge TCP sẽ lỗi. Chạy lại những bước đó ở ngoài sandbox.

## Quyết định đã tự chốt
- Giữ tên biến CSS hiện có, chỉ đổi `--cat` → `--accent`. Hai theme Kiln/Bisque cung cấp cùng một bộ biến.
- Bỏ nhóm "Đang chạy" ở sidebar: Bảng agent có số "Cần bạn", và làn agent đã cho thấy agent đang chạy.
- Mèo ở mọi làn chuyển động khi mức chuyển động là Đầy đủ; mức Nhẹ chỉ mèo ở composer chuyển động. Chủ repo chưa chọn giữa hai kiểu.
