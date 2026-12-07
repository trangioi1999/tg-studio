# Học gì từ Orca: đề xuất cho TG Studio

Ngày: 2026-12-05 · Nguồn: README và tài liệu `docs/site` của [stablyai/orca](https://github.com/stablyai/orca) (đọc ngày 2026-12-05), so với `docs/01-product-spec.md`, `docs/02-roadmap.md` và code hiện tại.

## 1. Tóm tắt

Orca và TG Studio giải cùng một bài toán: **một người chỉ huy nhiều coding agent dùng gói subscription của chính mình**. Orca đi trước rất xa về quy mô: khoảng 156k sao, 10k fork, YC, ra bản mỗi ngày, có app di động, máy chủ từ xa và bot trên Slack/Linear/GitHub.

Khuyến nghị: **đừng đua tính năng với Orca**. Giữ ba điểm khác biệt mà Orca cố tình bỏ, học nguyên các mẫu UX Orca đã chứng minh hiệu quả, và làm theo thứ tự "cái người dùng thấy mỗi ngày" trước "hạ tầng lớn".

Ba điểm khác biệt nên giữ:

1. **Duyệt trước khi đổi code.** Orca mặc định chạy agent với `--dangerously-skip-permissions`, coi worktree là hộp cát. TG Studio có thẻ duyệt, chế độ Chỉ hỏi, policy lệnh cấm. Với người làm trên repo thật, đây là lý do để chọn TG Studio.
2. **Số liệu trung thực về token, chi phí, hạn mức.** Orca chỉ có thanh hạn mức và "chi phí ước tính". TG Studio có sổ usage, ngân sách tự dừng, và vừa có dòng `↑ · ↓ · tổng · %` cho từng câu.
3. **Chat có cấu trúc làm trung tâm, nhẹ, song ngữ Việt–Anh.** Orca lấy terminal (Ghostty) làm gốc, chat là lớp phủ tuỳ chọn, chạy trên Electron. TG Studio chạy Tauri/Rust, nói chuyện với agent qua ACP và `claude -p`, giao diện tiếng Việt chuẩn.

## 2. Orca là gì (tóm tắt từ tài liệu)

| Mảng | Orca làm thế nào |
|---|---|
| Đơn vị công việc | **Worktree = một việc.** Mỗi việc có nhánh, thư mục, agent, tab riêng. Luồng chuẩn: thêm repo → tạo worktree → chọn agent → theo dõi → xem diff → ship. |
| Agent | Mọi CLI chạy trong terminal (hơn 30 agent). Nhận trạng thái qua OSC title và hook của CLI. Chat UI là tuỳ chọn, chuyển qua lại chat ↔ terminal mà vẫn giữ cuộc trò chuyện. |
| Trạng thái | Một bộ ký hiệu dùng chung ở mọi nơi: đang làm (xoay), **cần bạn** (dấu hỏi vàng), xong (xanh), lỗi (đỏ), nghỉ (xám). Đếm "Cần bạn" trên sidebar. |
| Thông báo | Báo khi agent chuyển từ đang làm sang nghỉ. Chuông có hộp thư, badge trên Dock, feed "Agents" gom mọi sự kiện kèm trích câu trả lời. |
| Review | **Annotate AI Diff**: ghi chú lên từng dòng diff rồi gửi một lần cho agent sửa. Đánh dấu dòng do AI viết (attribution). |
| Git | Commit, push, tạo PR ngay trong app. Commit message, mô tả PR và "Fix with AI" khi hook lỗi đều có AI làm hộ, với mẫu prompt sửa được theo repo. Gửi check CI lỗi hoặc review comment về cho agent sửa. |
| Điều phối | CLI `orca orchestration`: Run, Task (DAG), Dispatch, worker, tin nhắn, decision gate. Coordinator chia việc rồi kết thúc lượt, Orca đánh thức nó khi worker báo. |
| Cách ly | `orca.yaml` cho script chuẩn bị và thư mục dùng chung (`node_modules`). `.worktreeinclude` liệt kê tệp bị gitignore cần chép (`.env`). |
| Phiên | Quét transcript của CLI trên đĩa (`~/.claude/projects`, Codex…) để tìm và nối lại cả phiên chạy ngoài app. Agent nghỉ lâu thì tạm dừng tiến trình, mở lại thì tự nối lại (hibernation). |
| Nơi chạy | Máy này, SSH, máy chủ Orca từ xa, VM riêng cho mỗi worktree. Có app di động để nhận báo và trả lời. |
| Bot | Bot trên Slack/Linear/GitHub chạy bằng Claude Code/Codex của bạn, có lịch, trigger, bộ nhớ dạng `SOUL.md` / `MEMORY.md`. |
| Khác | Hạn mức nhiều nhà cung cấp trên thanh trạng thái, chuyển tài khoản không cần đăng xuất, Design Mode trong trình duyệt, chia pane tuỳ ý, plugin, đọc chính tả, điều khiển máy tính. |

## 3. Đặt hai bên cạnh nhau

| | Orca | TG Studio hiện nay |
|---|---|---|
| Triết lý | Tốc độ, agent tự chủ hoàn toàn trong worktree | Chỉ huy có kiểm soát: duyệt, số liệu, ngân sách |
| Giao diện gốc | Terminal, chat tuỳ chọn | Chat ở giữa, code và terminal trong tầm tay |
| Đơn vị | Worktree / workspace | Cuộc trò chuyện (run), nơi làm là "làm thẳng" hoặc "bản nháp" |
| Nhiều agent | Song song theo worktree, điều phối qua CLI | Song song + So sánh + ghép hunk, Pipeline, giao việc qua tg-bridge, Mission control |
| Duyệt | Tắt mặc định | Thẻ duyệt, Chỉ hỏi, policy |
| Usage | Thanh hạn mức, chi phí ước tính | Sổ usage, ngân sách, tự dừng, token và % hạn mức từng câu |
| Review | Ghi chú dòng gửi agent, attribution | Tab Thay đổi theo tệp, vạch màu agent trong editor |
| Nền tảng | Electron, macOS/Windows/Linux, di động | Tauri, macOS/Windows |

## 4. Học gì, không học gì

**Nên học (đã được Orca chứng minh, hợp với TG Studio):**

1. Một bộ trạng thái dùng chung mọi nơi, đặc biệt là **"Cần bạn"**.
2. Hộp thư / feed sự kiện để quay lại sau khi đi vắng.
3. **Ghi chú lên dòng diff rồi gửi một lần** cho agent.
4. Vòng git khép kín: hook lỗi, check CI lỗi, review comment → "Sửa bằng agent".
5. Một việc gắn một worktree, có trạng thái và ghi chú tiến độ.
6. Tệp cấu hình theo repo cho script chuẩn bị, thư mục dùng chung, tệp cần chép.
7. Nhập và nối lại phiên CLI đã chạy ngoài app.
8. Tạm dừng phiên nghỉ lâu, tự nối lại khi mở.
9. Nhảy nhanh tới bất kỳ cuộc trò chuyện hay việc nào bằng một phím tắt.

**Không học (ít nhất trong 6 tháng tới):**

- Mặc định bỏ duyệt: ngược nguyên tắc số 2 của sản phẩm.
- Hỗ trợ 30 agent qua terminal thô: mất phần chat có cấu trúc và số liệu chính xác. Giữ bốn agent và làm thật tốt.
- App di động riêng, VM đám mây, bot Slack: hạ tầng quá lớn với một người làm. Có lối tắt rẻ hơn (mục 6, giai đoạn E).
- Hệ plugin, theme marketplace: backlog.

## 5. Đề xuất UI/UX

Giữ bố cục chat-first, thêm ba thứ: thanh "Cần bạn", trạng thái thống nhất, hộp thư.

```
┌────────────────────────────────────────────────────────────────────────────┐
│ TG Studio   ⌘K Nhảy tới…                 ● 2 cần bạn   🔔 5   Claude 41% ▾ │
├───────────────┬──────────────────────────────────────┬─────────────────────┤
│ DỰ ÁN         │  fix-login-race · Claude · bản nháp  │ Thay đổi │ Code │ … │
│ ▾ tg-studio   │                                      │                     │
│   ? fix-login │  Bạn: sửa lỗi đăng nhập hai lần      │  src/auth.ts   +12  │
│   ⟳ token-ui  │  ▸ 7 bước · 3 tệp                    │   ┌ ghi chú dòng 42 │
│   ✓ docs      │  Claude: đã sửa, test qua…           │   │ "đừng đổi API"  │
│ ▸ ab-login    │  52s · ↑165k · ↓41k · 8.3M token · 3%│   └ Gửi 2 ghi chú → │
│               │                                      │                     │
│ + Việc mới    │ [ Hỏi trước ▾ ] [ Claude ▾ ]  Gửi ⌘↵ │  Commit · Push · PR │
└───────────────┴──────────────────────────────────────┴─────────────────────┘
```

- **Sidebar:** dự án → việc (cuộc trò chuyện). Mỗi dòng có ký hiệu trạng thái dùng chung: ⟳ đang làm, ? cần bạn, ✓ xong, ! lỗi, · nghỉ. Việc "cần bạn" nổi lên đầu nhóm.
- **Thanh trên:** nút "N cần bạn" mở thẳng thẻ duyệt hoặc câu hỏi đang chờ. Chuông mở hộp thư sự kiện. Hạn mức của nhà cung cấp gần chạm nhất, chuyển màu cảnh báo từ 80%.
- **⌘K:** nhảy tới việc, cuộc trò chuyện, tệp, lệnh.
- **Panel phải, tab Thay đổi:** ghi chú lên dòng, nút "Gửi N ghi chú" cho agent của việc đó. Khi commit lỗi vì hook, hiện nút "Sửa bằng agent".
- **Màu sắc và chữ** theo skill `tg-design`: sáng ấm mặc định, màu chỉ dành cho trạng thái, agent nhận diện bằng logo, có Tegi ở chỗ trống.

## 6. Kế hoạch theo giai đoạn

Mỗi giai đoạn ra một bản dùng được trên macOS và Windows. Thời lượng tính cho một người cùng agent.

### Giai đoạn A: Nhìn một lần là biết (2–3 tuần)

Mục tiêu: không phải bấm vào từng cuộc trò chuyện để biết agent nào cần mình.

| Việc | Xong khi |
|---|---|
| Bộ trạng thái dùng chung (đang làm / cần bạn / xong / lỗi / nghỉ) cho sidebar, tab, Mission control | Một hàm `runState(run)` duy nhất; mọi nơi dùng nó; đủ test |
| Nút "N cần bạn" trên thanh trên | Bấm vào là tới thẻ duyệt hoặc câu hỏi đang chờ, kể cả của agent con |
| Hộp thư sự kiện (mở rộng `NoticesService`) | Lưu lượt xong / lỗi / chờ duyệt / giao việc xong; chưa đọc có badge, cả trên Dock; bấm là nhảy tới đúng chỗ |
| ⌘K nhảy tới | Gõ vài chữ là mở được việc hoặc tệp trong mọi dự án đã mở |
| Hạn mức nhiều nhà cung cấp ở thanh trên | Claude và Codex, cửa sổ gần chạm nhất trước, cảnh báo từ 80% |
| Nghiệm thu M0/M5 còn dở | Đi hết luồng trên máy thật macOS và Windows |

### Giai đoạn B: Một việc, một worktree (3–4 tuần)

Mục tiêu: "việc" là đối tượng chính, ai cũng hiểu.

| Việc | Xong khi |
|---|---|
| Hộp thoại "Việc mới": tên, bắt đầu từ (nhánh / commit / PR), agent, nơi làm (thẳng / bản nháp), liên kết issue GitHub | Tạo xong là có nhánh, worktree (nếu bản nháp), cuộc trò chuyện; tạo chạy ngầm, có tiến độ |
| Tệp `tg.yaml` theo repo: script chuẩn bị (thay cho `ProjectSettings`), thư mục dùng chung, tệp cần chép (`.env`) | Bản nháp mới chạy được ngay, không phải cài lại `node_modules`; có test cho từng loại đường dẫn |
| Ghi chú tiến độ của việc (agent cập nhật qua tg-bridge) | Thẻ việc hiện một dòng "đang làm gì", trạng thái todo / đang làm / chờ review / xong |
| Xoá hoặc lưu trữ việc kèm nhánh | Một bấm, có hỏi lại khi nhánh còn commit chưa merge |
| "Đua" N agent cùng đề bài thành một việc có N nhánh | Dùng lại So sánh hiện có, thêm vào sidebar dưới một việc cha |

### Giai đoạn C: Vòng review khép kín (3 tuần)

Mục tiêu: review và sửa không phải chép tay giữa các màn.

| Việc | Xong khi |
|---|---|
| Ghi chú lên dòng diff, gửi một lần | Ghi chú bám theo dòng khi diff dịch chuyển; gửi thành một tin có đường dẫn và số dòng; ghi chú chưa xử lý còn lại để gửi tiếp |
| "Sửa bằng agent" khi commit lỗi vì hook | Agent nhận output của hook, message và danh sách tệp; không được bỏ qua hook |
| Mô tả PR do agent viết, mẫu prompt sửa được theo repo | Mẫu có biến `{branch}`, `{changedFiles}`, `{linkedIssue}`; viết commit message dùng model rẻ |
| Check CI lỗi / review comment trên PR → gửi cho agent (qua `gh`) | Một nút trên dòng PR; không tự chạy workflow (luật của repo) |

### Giai đoạn D: Phiên liên tục (2–3 tuần)

Mục tiêu: không mất việc khi đóng app hay khi agent nghỉ lâu, và dùng chung với CLI.

| Việc | Xong khi |
|---|---|
| Nhập phiên CLI từ `~/.claude/projects` và `~/.codex/sessions` | Danh sách theo dự án, có tìm kiếm; "Nối lại trong TG Studio" mở cuộc trò chuyện với `--resume` |
| "Mở trong terminal" cho một cuộc trò chuyện | Mở tab terminal chạy `claude --resume <id>`; quay lại chat vẫn tiếp được |
| Tạm dừng phiên nghỉ lâu | Phiên xong việc và không được xem trong 30 phút thì kill tiến trình; mở lại tự `--resume`; không đụng phiên còn agent con hay thẻ duyệt |

### Giai đoạn E: Điều phối và làm khi vắng mặt (4+ tuần, sau beta)

| Việc | Xong khi |
|---|---|
| Danh sách việc có phụ thuộc cho agent điều phối (mở rộng `delegate` của tg-bridge: task, `worker_done`, câu hỏi chặn) | Agent cha chia 3 việc, kết thúc lượt, được đánh thức khi từng việc xong; người dùng thấy cây việc |
| Lịch chạy theo repo (prompt định kỳ: cập nhật dependency, dọn test chập chờn) | Chạy ở Hỏi trước hoặc Chỉ hỏi, kết quả vào hộp thư |
| Bạn đồng hành di động kiểu rẻ: bot Telegram cho thông báo "cần bạn" và trả lời ngắn | Chỉ máy của người dùng gọi ra ngoài; token bot trong Keychain; tắt được hoàn toàn |

## 7. Cách làm việc

- **Nhịp ra bản:** mỗi tuần một bản patch, kèm CHANGELOG ngắn, ảnh hoặc GIF (đã có `scripts/capture-screens.js`).
- **Tài liệu như sản phẩm:** Orca có trang "Phiên đầu tiên với 3 agent trong 5 phút" làm trang quan trọng nhất. TG Studio nên có trang tương tự trong `docs/user-guide.md`: mở dự án → giao việc → duyệt → commit, dưới 5 phút.
- **Cộng đồng Việt:** README song ngữ, một nhóm Discord hoặc Zalo, beta 20–50 người như lộ trình đã ghi.
- **Đo những gì quan trọng** (tính cục bộ, không gửi đi đâu):
  - thời gian từ câu hỏi đầu tới khi commit;
  - số lần "cần bạn" trên mỗi việc;
  - token và % hạn mức trên mỗi commit được giữ lại.
- **Giữ luật hiện có:** hai backend, song ngữ, không tự chạy workflow, test thật bằng `-- --ignored`.

## 8. Rủi ro

| Rủi ro | Cách giảm |
|---|---|
| Orca ra tính năng nhanh hơn, người dùng so sánh | Không đua số lượng; nói rõ ba điểm khác biệt trên README và trang tải |
| Phạm vi phình to | Mỗi giai đoạn chỉ nhận đúng bảng của nó; ý mới vào backlog |
| CLI đổi định dạng (đã gặp với `claude -p`) | Giữ contract test bằng fixture JSONL, ghim phiên bản đã kiểm chứng |
| Hạn mức tụt nhanh vì ngữ cảnh lớn | Gợi ý thu gọn khi ngữ cảnh vượt ngưỡng; hiện % hạn mức từng câu (đã có) |

## 9. Bước tiếp theo đề xuất

1. Chốt ba điểm khác biệt và thứ tự các giai đoạn A → E.
2. Viết thiết kế chi tiết cho giai đoạn A (bộ trạng thái dùng chung, nút "cần bạn", hộp thư, ⌘K), rồi lập kế hoạch và làm.
3. Cập nhật `docs/02-roadmap.md` với các giai đoạn đã chốt.
