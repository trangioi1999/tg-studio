# Hướng dẫn sử dụng TG Studio

TG Studio điều phối các agent lập trình (Claude Code, Codex, Gemini CLI, Kiro CLI) đã cài trên máy bạn: giao việc, duyệt lệnh, xem và chấp nhận từng thay đổi, so sánh nhiều agent, theo dõi chi phí. App không tự gọi API của hãng nào; mỗi agent chạy bằng tài khoản mà CLI của nó đang đăng nhập.

## 1. Cài đặt

**Windows:** chạy `TG-Studio_x.y.z_x64-setup.exe`. Bản chưa ký số sẽ hiện cảnh báo SmartScreen: bấm *More info* → *Run anyway*. Windows 10 cần WebView2; nếu máy chưa có, bộ cài tự tải.

**macOS:** mở tệp `.dmg`, kéo TG Studio vào Applications. Bản chưa ký số: lần đầu chuột phải vào app → *Open*. Nếu macOS báo "app bị hỏng" hoặc không mở được (thường gặp khi tải qua trình duyệt hay chat), chạy một lần trong Terminal: `xattr -cr "/Applications/TG Studio.app"`. Bản trên trang tải là universal (Mac Intel và Apple Silicon); bản `…_aarch64.dmg` build trên máy chỉ chạy trên Apple Silicon.

**Cần thêm:**
- Ít nhất một agent CLI, ví dụ `npm i -g @anthropic-ai/claude-code`.
- Git, nếu muốn dùng chế độ Sửa code.
- Node.js (có `npx`), để lần đầu chạy Sửa code app tải adapter ACP của Claude/Codex.
- Nên cài sẵn adapter để Sửa code không phải tải qua `npx` mỗi lần mở phiên: `npm i -g @agentclientprotocol/claude-agent-acp@0.100.0 @agentclientprotocol/codex-acp@2.5.0`.

## 2. Lần đầu mở app

Màn chào mừng có nút **Mở thư mục dự án…** và, ngay dưới, các agent app tìm thấy trên máy (chưa cài thì có nút chép lệnh cài). Chọn thư mục xong là vào màn bắt đầu: dòng nhỏ cho biết dự án, nhánh và còn tệp chưa commit không; ô chat (nút **+ So sánh với…** giao cùng việc cho vài agent); bốn thẻ agent ghi model và hạn mức đã dùng (bấm để chọn agent, agent chưa cài thì mở Cài đặt); mục **Bắt đầu từ** có Hỏi về code (chuyển sang Chỉ hỏi), Sửa test đang hỏng (điền sẵn yêu cầu) và Pipeline (giao theo bước). Agent nào cần đăng nhập thì chạy lệnh đăng nhập của CLI đó trong terminal (ví dụ `claude`); lệnh có ở **Cài đặt → Agent**.

**Ngôn ngữ:** **Cài đặt → Chung** có Tiếng Việt, English hoặc Theo hệ thống. Đổi là có hiệu lực ngay, kể cả cuộc trò chuyện đang chạy; không cần mở lại app. Tin nhắn của agent và chữ app gửi cho agent không đổi theo lựa chọn này.

Cài đặt › **Chung**: ngôn ngữ, giao diện sáng/tối, **màu nhấn**, **chuyển động** (Đầy đủ / Nhẹ / **Tắt** để bỏ mọi hiệu ứng), cỡ chữ và **ảnh nền**: 9 nền có sẵn, **màu tự chọn** (bấm ô Màu tự chọn để mở bảng màu) hoặc ảnh của bạn, kèm thanh độ đặc của khung.

## 3. Màn chính

| Vùng | Nội dung |
|---|---|
| Thanh trên | Nút thu gọn thanh bên, tên dự án và nhánh (bấm để gõ đường dẫn), tên cuộc trò chuyện, chip **Giả lập** khi chạy thử trong trình duyệt. Bên phải: chi phí của cuộc trò chuyện, nút **…** (xoá cuộc trò chuyện) và nút ẩn/hiện panel; hai nút này chỉ có ở màn chat |
| Cột trái | **Trò chuyện mới**, **Tìm kiếm** (⌘K / Ctrl+K: cuộc trò chuyện rồi tệp), **Sử dụng và chi phí**, **Cài đặt**, rồi nhóm **Dự án** (nút thư mục bên cạnh để mở thêm dự án; nút `…` của một dự án mở trang thiết lập của nó) với các cuộc trò chuyện của từng dự án. Dưới cùng là dòng Tegi (phiên đang chạy) và **Tài khoản và mạng** để đổi nhanh tài khoản của từng agent và proxy. **Bảng agent** là view **Agent** ở giữa thanh tiêu đề (số bên cạnh là yêu cầu duyệt đang chờ); ⌘1/2/3 (Ctrl+1/2/3) chuyển Chat / Agent / Code. Thu gọn thành dải biểu tượng bằng ⌘B / Ctrl+B; cửa sổ hẹp hơn 1200 px thì tự thu gọn, ⌘B mở danh sách đè lên khung chat |
| Giữa | Cuộc trò chuyện và ô chat. Thẻ duyệt luôn ghim ngay trên ô chat |
| Bên phải | Panel ba tab: **Tiến độ** (kế hoạch của agent với bước đang làm, các agent trong cuộc trò chuyện kèm vai trò và trạng thái (bấm để mở cửa sổ lớn), ngữ cảnh đang dùng: tệp agent đã mở, tệp đính kèm, MCP server, tệp ghi nhớ; cuối là thẻ số tệp đã đổi, bấm **Xem lại** sang tab Thay đổi), **Thay đổi** (số tệp agent sửa; tệp, commit, hoàn tác, push; khi chạy nhiều agent có nút **So sánh**), **Tệp** (cây tệp và editor, nút thư mục bật/tắt cây tệp). Bên dưới là ngăn **Terminal \| Log**, thu/mở bằng nút mũi tên, kéo mép trên để đổi cao. Panel chỉ đổi tab khi bạn bấm hoặc mở thứ gì đó: mở tệp (cây tệp, ⌘P) sang **Tệp**, **Xem thay đổi** sang **Thay đổi**. Esc hoặc nút ẩn/hiện panel đóng panel. Mỗi cuộc trò chuyện giữ tab tệp riêng. Tự mở một lần cho mỗi cuộc trò chuyện khi agent có kế hoạch, giao việc cho agent khác hoặc có thay đổi đầu tiên; panel nằm cạnh khung chat, không che thẻ duyệt. Ở Bảng agent và Cài đặt panel ẩn |

**Hạn mức 5 giờ và 7 ngày** của từng agent nằm ở màn **Sử dụng và chi phí**. Số do CLI báo: Codex đọc từ log phiên của nó, Claude có số sau lượt chạy đầu.

Tệp mở từ **Dự án** chỉ đọc; muốn sửa thì giao cho agent. Tệp trong **Bản nháp** sửa được.

Khung tệp dùng như một editor:
- **Đổi cỡ khung:** kéo đường viền giữa các khung (cột trái, khung chat với khung code, cây tệp, khung log). Bấm đúp vào đường viền để về cỡ mặc định. App nhớ cỡ cho lần sau.
- **Mở nhanh tệp:** ⌘P (Windows: Ctrl+P), gõ vài chữ trong tên tệp rồi Enter.
- **Cây tệp:** thư mục dự án mở dần khi cần; ô **Lọc tệp** chỉ hiện các tệp có chữ đã gõ; nút ⊟ thu gọn mọi thư mục. Tệp đang mở luôn được hiện ra trong cây.
- **Tab xem trước:** bấm một lần vào tệp thì mở tab xem trước (tên in nghiêng), tệp bấm tiếp theo sẽ thay chỗ nó. Bấm đúp vào tệp hoặc vào tab để giữ tab lại. Bấm chuột giữa vào tab để đóng.
- **Trong editor:** bản đồ thu nhỏ bên phải, dòng hàm/khối đang đọc ghim ở trên, ⌘F để tìm, Alt+Z bật/tắt xuống dòng. Dòng dưới cùng hiện vị trí con trỏ, số ký tự đã chọn và ngôn ngữ.

Phím tắt hiện cạnh nút: trên Windows là Ctrl, trên macOS là ⌘.

## 4. Chat với agent

Gõ yêu cầu rồi Enter; Shift+Enter để xuống dòng. **Gõ tiếp là chat tiếp với cùng agent**, không tạo agent mới. **Dừng** chỉ dừng câu đang chạy. **Trò chuyện mới** để bắt đầu việc khác.

Gõ `@codex ...` hoặc đổi agent để giao tiếp: agent mới làm trên cùng bản nháp và nhận tóm tắt.

Dưới ô chat có hai nút:

- **Chip agent** (logo + tên, `Ctrl+Shift+M`): bên trái chọn agent, bên phải chọn **model** và **mức suy nghĩ**. Danh sách model đọc từ chính CLI nên luôn đúng với tài khoản của bạn; app nhớ lựa chọn cho từng agent. Cuối menu có **Giao cho nhiều agent…** và **Theo các bước…**.
- **Chip quyền** (mọi agent đều có đủ 3 mức):
  - **Chỉ hỏi**: agent đọc code rồi trả lời, không sửa tệp nào. Nếu Claude lên kế hoạch sửa code, trên ô chat hiện thẻ **Làm luôn**: bấm thì cuộc trò chuyện chuyển sang Hỏi trước và Claude làm theo kế hoạch đó.
  - **Sửa code · hỏi trước** (mặc định): agent vẫn trả lời câu hỏi như thường; khi cần sửa hay chạy lệnh nhạy cảm thì hiện thẻ duyệt, bạn đồng ý là agent làm.
  - **Tự làm**: agent tự sửa và chạy lệnh, không xin phép (`git push`, `merge` vẫn bị chặn).
- **Chip nơi làm việc** (khi sửa code):
  - **Thư mục hiện tại** (mặc định): agent sửa thẳng code của bạn. Tab Thay đổi liệt kê các tệp agent sửa như Source Control: chọn tệp rồi **Commit**, hoặc **Hoàn tác** về như trước khi agent sửa.
  - **Bản nháp từ nhánh…**: agent làm trong bản sao riêng tạo từ nhánh bạn chọn; code thật chỉ đổi khi bạn bấm **Áp vào thư mục**.

| Lựa chọn | Khi nào dùng |
|---|---|
| **Giao cho nhiều agent** | Cùng một yêu cầu cho nhiều agent, mỗi agent một bản nháp, rồi so sánh |
| **Theo các bước** | Các bước nối tiếp, mặc định Plan → Build → Review; chọn agent cho từng bước, sửa mẫu prompt bằng **Sửa mẫu** |

**Đổi chế độ giữa phiên:** chọn Chỉ hỏi / Hỏi trước / Tự làm ở chip quyền; lựa chọn được áp khi gửi tin tiếp. Phiên đang mở và hỗ trợ đổi quyền sẽ tiếp tục trên cùng phiên, kể cả Claude chuyển từ Chỉ hỏi sang sửa code. Nếu phiên Chỉ hỏi nằm trong bản nháp tạm hoặc không thể đổi tại chỗ, app mở phiên mới trong cùng cuộc trò chuyện, kèm tóm tắt và ghi chú. Đổi agent cũng giữ cuộc trò chuyện và chuyển tóm tắt cho agent mới.

**Bảng context (ngữ cảnh):** bấm chip phần trăm cạnh ô chat để xem mức đã dùng và sức chứa. Đầu bảng là **Môi trường**: tài khoản đang chạy (nút bánh răng mở Cài đặt › Tài khoản), dự án và nhánh. Khi CLI cung cấp (hiện là Claude), bảng có phân bổ token theo nhóm, phần **Từ lần cập nhật trước** (token lượt vừa rồi thêm vào), các tool **deferred** (chỉ liệt kê, chưa nạp nên không tính phần trăm), danh sách tệp ghi nhớ và tool MCP (bấm tên nhóm để mở) và ngưỡng tự thu gọn. Khi mức dùng tụt mạnh so với lần đo trước, bảng ghi **Đã thu gọn …**. Agent chỉ báo tổng hoặc phần trăm thì bảng chỉ hiện số liệu đó; không có dữ liệu thì chip không hiện. Khi phiên hỗ trợ và đang rảnh, dùng **Thu gọn ngay (/compact)**. Mở bảng sẽ yêu cầu cập nhật số liệu.

![Danh sách skill khi gõ /](images/skills.png)

Đính kèm ảnh và tệp: dán ảnh chụp màn hình vào ô chat (Ctrl+V / ⌘V), kéo thả tệp vào ô chat, hoặc bấm **+ → Đính kèm tệp** để chọn. Tối đa 10 tệp, mỗi tệp 25 MB; bấm × để bỏ. Ảnh (PNG, JPG, GIF, WebP) được gửi thẳng cho agent nhận ảnh (Claude, Codex và các agent qua ACP có báo nhận ảnh); tệp chữ nhỏ được gửi kèm nội dung; tệp khác và ảnh cho agent không nhận ảnh được gửi kèm đường dẫn để agent tự mở. Tệp lưu trong thư mục dữ liệu của app, không ghi vào repo, và vẫn hiện trong tin nhắn khi mở lại cuộc trò chuyện.

Gọi skill: gõ `/` ở đầu ô chat để mở danh sách skill và lệnh của agent đang chọn, chia nhóm **Skill của dự án**, **Skill trên máy**, **Plugin**, **Lệnh**. Gõ tiếp để lọc, ↑/↓ để chọn, Enter hoặc Tab để chèn, Esc để đóng. Với Codex, skill gọi bằng `$` ở bất kỳ đâu trong câu. App đọc danh sách từ chính agent (mở phiên không gửi prompt, không tốn token), nên skill trong `.claude/skills/` (Claude) hay `.agents/skills/` (Codex) của dự án đều hiện ra. Mục **Cài đặt → Kết nối** có phần *Skill agent đang thấy* liệt kê đủ cho dự án đang mở.

Xoá một cuộc trò chuyện: rê chuột lên nó ở cột trái, bấm biểu tượng thùng rác, hộp xác nhận hiện agent, số lượt và chi phí, bấm **Xoá cuộc trò chuyện**. Lịch sử chat và bản nháp của nó bị xoá; thay đổi đã nằm trong code của bạn vẫn giữ nguyên, số liệu Chi phí không đổi. Không xoá được khi agent đang chạy.

![Hộp xác nhận xoá cuộc trò chuyện](images/delete.png)

Trong chat, các bước agent làm (đọc tệp, chạy lệnh…) hiện thành từng dòng kiểu CLI (tên công cụ, đối số, kết quả, thay đổi ngắn); luôn thấy 3 bước gần nhất, các bước trước đó gập lại thành "N bước trước". Câu trả lời hiển thị đúng định dạng (đậm, danh sách, code). Cột trái có logo agent và trạng thái: chấm xanh dương là **Đang chạy**, chấm vàng kèm chữ **Chờ duyệt**, nhãn **Xong** (xanh lá), **Lỗi** (đỏ). Vòng quay chỉ có ở đầu câu trả lời đang chạy.

Thư mục không cần Git, giống Claude Code CLI: agent làm thẳng trong thư mục, tab **Thay đổi** vẫn xem và hoàn tác được từng tệp (app giữ một bản theo dõi ẩn trong dữ liệu của app, không tạo `.git` trong thư mục của bạn). Thư mục không có Git thì không có bản nháp, không giao cho nhiều agent cùng lúc và không commit/push; muốn những thứ đó thì chạy `git init` cho thư mục. Repo Git chưa có commit nào thì app có nút **Tạo commit đầu tiên**. Tệp chưa commit không có trong bản nháp, app sẽ cảnh báo trước.

## 5. Duyệt lệnh

![Thẻ duyệt lệnh ghim trên ô chat](images/approval.png)

Khi agent muốn chạy lệnh hoặc sửa tệp, thẻ **Cần bạn duyệt** hiện ra:
- **Cho phép lần này**.
- **Luôn cho phép `npm test *`**: lưu quy tắc cho repo + agent này; lệnh ghép (`;`, `&&`, `|`…) không bao giờ được tự cho phép.
- **Từ chối**.

Phiên do app mở luôn xin duyệt, kể cả khi Claude Code trên máy đặt chế độ tự duyệt.

`git push`, merge và `gh pr merge` luôn bị từ chối. View **Agent** ở thanh tiêu đề có số thẻ đang chờ.

## 6. Review và commit

![Kết quả, thẻ thay đổi và tab Thay đổi](images/chat-review.png)

Thay đổi của agent là thay đổi git bình thường, không phải duyệt từng đoạn.

- Tab **Thay đổi** ghi tổng ("12 tệp · +340 −120"), ô nội dung commit (gợi ý từ yêu cầu của bạn) và hai nhóm tệp:
  - **Của agent**: tệp agent sửa trong cuộc trò chuyện, mặc định được chọn để commit.
  - **Bạn tự sửa**: tệp bạn đã đổi trước khi agent bắt đầu, mặc định không chọn.
- Ô **Nội dung commit** nằm trên cùng. **Viết bằng agent** nhờ agent của cuộc trò chuyện (nút logo bên cạnh để đổi sang agent khác) đọc diff của các tệp đã chọn và viết nội dung theo kiểu commit gần đây của repo; agent chỉ đọc, không commit; Gemini và Kiro viết qua một phiên ngắn mà mọi quyền dùng tool đều bị từ chối. Việc này tốn token của agent được chọn. Sửa lại tuỳ ý rồi bấm Commit.
- **Commit N tệp** chỉ commit các tệp được chọn. Phần bạn đã tự stage ở tệp khác vẫn giữ nguyên.
- **↶** ở mỗi tệp, hoặc **Hoàn tác tất cả**, trả tệp về đúng như trước khi agent sửa (không về commit cuối), nên phần bạn sửa dở trước đó không mất. Tệp agent tạo mới bị xoá.
- Bấm một tệp để mở trong editor (panel chuyển sang tab **Tệp**); dòng agent sửa có vạch màu. Giữ hay bỏ là theo cả tệp, không theo từng đoạn.
- Khi agent đang sửa, tab vẫn xem được nhưng Commit và Hoàn tác bị khoá.
- Bản nháp: **Áp vào thư mục** đưa toàn bộ thay đổi vào code thật một lần, rồi Commit.
- **Bỏ bản nháp** khi không cần nữa, hoặc xoá cả cuộc trò chuyện ở cột trái.
- Dưới cùng là nhánh hiện tại và số commit chưa đẩy (↑2 ↓0). **Push** đẩy nhánh lên remote (lần đầu tự đặt upstream, không bao giờ force). **Tạo PR** hiện khi máy có GitHub CLI (`gh`) đã đăng nhập và bạn đang ở nhánh khác nhánh chính: sửa tiêu đề, nội dung rồi bấm, app push nếu cần và mở PR trong trình duyệt. Nhánh đã có PR thì hiện **Mở PR**. Push báo chưa đăng nhập thì đăng nhập git/gh trong Terminal rồi thử lại.

### Terminal

Ngăn dưới của panel phải có hai tab: **Terminal** và **Log**, dùng được ở cả ba tab trên. Thu ngăn lại không tắt terminal: mở lại vẫn thấy đúng màn hình và lệnh đang chạy. Mỗi cuộc trò chuyện có một terminal riêng (zsh/bash trên macOS, PowerShell trên Windows), mở ở đúng thư mục agent đang làm: bản nháp nếu làm trong bản nháp, thư mục dự án nếu làm thẳng. Đổi cuộc trò chuyện thì terminal đổi theo, terminal cũ vẫn chạy ngầm. Shell thoát thì bấm **Mở lại**. Xoá cuộc trò chuyện thì terminal của nó đóng theo.

### Thiết lập dự án: script chuẩn bị và lệnh kiểm tra

Bấm nút `…` cạnh tên dự án ở thanh bên để mở trang của dự án. Đầu trang có đường dẫn, nhánh, nút **Mở trong Finder** (Windows: **Mở thư mục**) và **Gỡ khỏi danh sách** (chỉ bấm được khi dự án không có cuộc trò chuyện và không đang mở). Mọi thay đổi tự lưu.

- **Script chuẩn bị** chạy một lần trong mỗi bản nháp mới, trước khi agent bắt đầu. Bản nháp chỉ có tệp đã commit, nên dùng nó để chép `.env` hay cài thư viện, ví dụ `cp "$TG_ROOT_PATH/.env" . && npm install` (Windows: `Copy-Item "$env:TG_ROOT_PATH\.env" . ; npm install`). Script hỏng thì run dừng trước khi agent chạy, kèm phần cuối output. Dưới ô lệnh ghi lần chạy cuối (thời gian, đạt hay lỗi).
- **Kiểm tra sau mỗi lượt** (ví dụ `npm test`) chạy sau mỗi lượt agent có sửa tệp, kết quả hiện trong Nhật ký làm việc. Công tắc bên cạnh tắt kiểm tra mà vẫn giữ lệnh. Ô **Nhờ agent sửa khi lỗi, tối đa N lần**: lệnh hỏng thì app gửi phần cuối output cho agent sửa (mặc định 2 lần). Bạn gửi câu mới hoặc bấm Dừng thì vòng này dừng. Dưới ô lệnh ghi lần kiểm tra cuối và đã gửi agent nào sửa.
- **Mặc định cho dự án này**: agent, nơi làm việc (Tại chỗ / Bản nháp) và nhánh gốc của bản nháp cho cuộc trò chuyện mới trong thư mục này, thay cho Cài đặt chung; để "Theo Cài đặt" là dùng cài đặt chung. Dòng MCP server liệt kê các server bật cho dự án; bấm để sửa ở **Cài đặt › Kết nối**.
- Thiết lập lưu trong app, không ghi tệp nào vào repo.

## 7. Song song: so sánh và ghép

![So sánh hai bản](images/compare.png)

- Tab **So sánh**: mỗi agent một thẻ (tệp, dòng, token, chi phí, thời gian). **Dùng bản này** áp nguyên một bản (tất cả hoặc không gì), rồi Commit và **Dọn bản nháp của nhóm**.
- **Ghép thủ công**: chọn từng thay đổi từ các bản khác nhau → **Tạo bản ghép** → nhập lệnh kiểm tra (ví dụ `npm test`) → **Chạy kiểm tra** → **Dùng bản ghép**. Hai thay đổi trùng chỗ sửa không ghép được.

## 8. Bảng agent

Mở view **Agent** ở thanh tiêu đề (⌘2) để xem mọi cuộc trò chuyện có agent đang chạy hoặc chờ duyệt trên các dự án, cùng những cuộc trò chuyện có lượt kết thúc trong 24 giờ qua. Mỗi cuộc trò chuyện có một thẻ cho lượt chính mới nhất; agent con có thẻ riêng ghi **agent con của …**.

Đầu trang là số liệu hôm nay: đang chạy, cần bạn, xong hôm nay, chi hôm nay, token hôm nay; có agent chờ duyệt thì cuối dải có Tegi, bấm để mở cuộc trò chuyện đó. Khi có thẻ của nhiều dự án, các nút **Mọi dự án** và tên từng dự án ở góc phải để lọc.

Thẻ chia bốn cột: **Đang chạy**, **Cần bạn**, **Xong**, **Lỗi** (lượt đã nghỉ lâu hoặc nạp lại từ phiên trước nằm ở **Xong**). Mỗi thẻ có logo agent, tên việc, một dòng phụ (dự án và bước cuối, lệnh đang chờ, hay lỗi), thanh tiến độ của kế hoạch khi đang chạy, thời gian và chi phí. Thẻ **Cần bạn** hiện lệnh đang xin và hai nút **Cho phép lần này** / **Từ chối**; các nút biến mất khi yêu cầu đã được trả lời ở chat hoặc nơi khác. Bấm phần còn lại của thẻ (hoặc Tab tới thẻ rồi Enter) để mở cửa sổ lớn. Chưa có lượt nào thì có mèo ngủ và lời nhắc.

**Cửa sổ lớn:** bên trái liệt kê các agent trong cuộc trò chuyện, agent con nằm dưới cha; dùng ↑/↓ để đổi agent. Bên phải có **Trực tiếp**, **Thay đổi**, **Việc được giao**. Có thể nhắn riêng khi phiên hỗ trợ, dừng agent đang chạy hoặc **Ghim xuống khung dưới**. Esc đóng cửa sổ và trả tiêu điểm về thẻ vừa mở.

## 9. Usage, chi phí, ngân sách

- Màn **Chi phí**: chi phí và token theo ngày theo agent, bảng mọi lượt chạy, **Xuất CSV** (lưu vào Downloads). Bảng giá và ngân sách sửa ở **Cài đặt → Ngân sách và giá** (nút **Giá & ngân sách** ở màn Chi phí mở thẳng tới đó).
- **reported**: chi phí do CLI tự báo (Claude Code). **estimated**: token × bảng giá bạn nhập. **chưa có giá**: chỉ có token.
- **Bảng giá** (USD / 1 triệu token): mỗi dòng là một model; **+ Thêm model** (để trống tên model là giá cho mọi model còn lại của agent), bấm một dòng để sửa. Giá mới áp cho lượt chạy từ đầu hôm nay, lượt cũ hơn giữ giá cũ. Cột Ghi cache chỉ để tham khảo.
- **Ngân sách**: ba thẻ Hằng ngày, Hằng tháng, Mỗi lượt chạy (bấm "trên $…" để đổi mức). Vượt mức lượt chạy thì run đó dừng; chạm mức ngày hoặc tháng thì mọi run dừng và không giao việc mới được. Nhiều agent chỉ báo chi phí khi xong, nên việc dừng chỉ xảy ra khi đã có số.
- **Hạn mức gói** (5 giờ, 7 ngày) ở màn **Sử dụng và chi phí**: Claude đọc bằng lệnh `/usage` của Claude Code (không tốn token) lúc mở app và mỗi 5 phút; Codex đọc từ nhật ký phiên của Codex, cả khi bạn chạy Codex ngoài app. Bấm vào số để cập nhật ngay. Với gói Pro/Max, "chi phí" chỉ là giá API quy đổi; phần bị trừ thật là hạn mức gói.

## 10. Kết nối: MCP và Skills

Ở **Cài đặt → Kết nối**.


- **MCP servers**: bên trái là tg-bridge và các server, bên phải là thẻ của server đang chọn. **+ Thêm server** (stdio: lệnh + tham số + biến môi trường; http: URL + header; có mẫu GitHub, Filesystem, Playwright). Thẻ cho chọn agent được dùng, xem phạm vi (mọi dự án, hoặc chỉ dự án đang mở lúc thêm), **Kiểm tra kết nối** (chạy server, liệt kê tool, lưu kết quả) và Sửa / Gỡ. Công tắc trên mỗi hàng tắt server mà không xoá. App đưa server vào từng phiên của agent, không sửa tệp cấu hình của agent. Server http chỉ gửi cho agent báo hỗ trợ. Giá trị biến môi trường và header lưu trong Keychain của máy.
- **Skills**: mỗi agent một chip (Claude, Codex, Kiro) với các skill agent đó đọc được, gom theo Dự án này / Skill của bạn / Từ plugin; ô **Lọc skill** tìm theo tên và mô tả. Chip **Thư viện** là các `SKILL.md` lưu trong app: **Skill mới**, **Nhập thư mục** (chọn một thư mục có `SKILL.md`), rồi cài cho từng agent ở mức dự án hoặc mức máy; bản khác sẵn có được sao lưu trước khi ghi.

### Nhiều tài khoản, gateway và proxy

- **Tài khoản** (**Cài đặt → Tài khoản**): Claude Code và Codex có nhiều tài khoản cùng đăng nhập sẵn. "Mặc định" là cấu hình bạn đang dùng ngoài terminal. Mỗi lần đăng nhập là một thẻ (kể cả đăng nhập CLI của Gemini và Kiro) với hạn mức ngay trên thẻ; lọc theo agent bằng các chip phía trên. Thêm tài khoản: chọn **Gói** (app mở lệnh đăng nhập của agent, bạn đăng nhập trong trình duyệt) hoặc **API key**. **Đăng nhập trong** chọn nơi mở trang đăng nhập: **Hồ sơ riêng** (mặc định khi máy có Chrome, Edge, Brave, Chromium hoặc Firefox: mỗi tài khoản một hồ sơ trình duyệt, không lẫn với tài khoản bạn đang duyệt web), **Ẩn danh**, hoặc **Trình duyệt mặc định**. Codex ngoài trình duyệt mặc định đăng nhập bằng mã một lần hiện trong hộp thoại; nếu ChatGPT từ chối, bật đăng nhập bằng mã thiết bị trong phần bảo mật của ChatGPT. Bấm **Dùng cho …** để đổi, **Đăng xuất** để đăng xuất CLI của tài khoản đó; phiên đang chạy giữ tài khoản cũ. Trong khung chat, ô chọn agent cũng có phần Tài khoản; đổi giữa cuộc trò chuyện thì app mở phiên mới kèm tóm tắt.
- **Gateway** (**Cài đặt → Proxy → + Thêm proxy → Gateway**): nhập địa chỉ và khoá (app đọc `/v1/models` và cho chọn model theo đường đi: Kiro, Claude API, OpenRouter…), hoặc **Dán JSON** `settings.json`/khối `env`/tệp `.env`: app tách thành bảng, khoá và token tự vào Keychain, mục đổi cách chạy tiến trình hay quyền bị bỏ qua. **cc-gateway** là công tắc trên tài khoản Gói của Claude: vẫn đăng nhập claude.ai, request đi qua Worker của bạn.
- **Proxy**: thêm proxy HTTP hoặc SOCKS ở **Cài đặt → Proxy** (mật khẩu vào Keychain), rồi chọn ở **Cài đặt → Mạng**: **Trực tiếp** (mặc định) hoặc **Qua một proxy** cho mọi agent, hoặc chọn riêng từng agent ở thẻ **Đường của từng agent** (ví dụ Claude qua gateway, Codex qua proxy công ty, Kiro đi thẳng); bảng **Tài khoản và mạng** ở cuối thanh bên cũng đổi được từng agent. Gateway là chỗ request của Claude đi tới thay vì Anthropic: Claude vẫn dùng tài khoản bạn chọn (ví dụ gói đã đăng nhập), app chỉ thêm địa chỉ và biến của gateway; gateway có token riêng thì dùng token đó. Proxy HTTP/SOCKS áp cho agent chọn nó và MCP server agent đó chạy. Với Claude, gateway và proxy loại trừ nhau. Thẻ kiểm tra không gửi prompt, không tốn token.

## 11. tg-bridge: các agent phối hợp

Mỗi task Sửa code nhận thêm một MCP server `tg-bridge` do TG Studio cung cấp. Agent dùng nó để:
- **báo tiến độ**: hiện thành thanh tiến độ ở cuộc trò chuyện;
- **ghi chú chung**: agent cùng task (nhóm song song, các bước pipeline) đọc được; xem ở tab **Plan**;
- **đề xuất chuyển việc** cho agent khác: hiện thẻ ở cuộc trò chuyện. Bấm nút giao việc trên thẻ thì agent kia mới chạy (làm tiếp trong cùng bản nháp nếu task trước đã xong);
- **xin duyệt** việc ngoài phạm vi: hiện thẻ duyệt như lệnh thường;
- **giao một phần việc** cho agent khác chạy song song (xem bên dưới).

![Claude giao Codex viết test, dòng Codex lồng trong tin nhắn của Claude](images/delegate.png)

**Agent con.** Khi task có phần làm độc lập được, agent đang làm (ví dụ Claude) có thể tự giao phần đó cho Codex hoặc một Claude khác:

- Ở **Tự làm**, agent tự chia việc, tự giao, tự đợi và tự gộp kết quả, không hỏi gì. Ở **Hỏi trước**, app hiện thẻ "Giao cho Codex: …" để bạn cho phép. Ở **Chỉ hỏi** không giao được.
- Mỗi agent con là một dòng lồng trong tin nhắn của agent đã giao: avatar, việc được giao, trạng thái, thời gian, chi phí và nút ⤢ mở cửa sổ lớn. Khi agent con đang chạy, ngay dưới dòng là khung terminal nhỏ với 3 dòng cuối nó làm; xong thì còn một dòng tóm tắt. Kế hoạch của agent hiện thành thẻ **Kế hoạch** ngay trong tin nhắn (bước xong, bước đang làm, bước còn lại). Bấm vào dòng để mở khung nhật ký trực tiếp ngay trong chat; mỗi tin nhắn chỉ mở một khung, mở cái khác thì cái trước gập lại, và agent con xong thì khung tự gập về dòng tóm tắt. Nút **Mở to** mở cửa sổ lớn với danh sách agent, nhật ký, tệp thay đổi và việc được giao; **Ghim xuống khung dưới** lọc tab Log ở ngăn dưới của panel phải chỉ còn agent đó. Có nút **Dừng** khi đang chạy. Dừng agent cha thì các agent con cũng dừng. Subagent mà Claude tự mở cũng hiện thành dòng như vậy, nhưng không có nút Dừng riêng: dừng Claude thì subagent dừng theo.
- Agent con làm trong bản nháp riêng chụp từ thư mục của agent cha, nên không đè tệp agent cha đang sửa. Xong việc, các tệp của nó được gộp về thư mục của agent cha (gộp từng dòng khi cả hai cùng sửa một tệp) và hiện trong tab Thay đổi như mọi thay đổi khác. Tệp xung đột thì agent cha tự gộp; dòng của agent con ghi rõ tệp nào.
- Tối đa 3 agent con chạy cùng lúc; agent con không giao tiếp được cho agent khác. Agent chưa cài thì agent cha tự làm phần đó.
- Subagent có sẵn của Claude Code (khi Claude tự chia việc bằng tool Task/Agent) cũng hiện thành dòng lồng như vậy, thay vì trộn vào nhật ký của Claude.

tg-bridge chỉ nghe trên máy bạn (127.0.0.1), mỗi task một token. Tắt ở **Cài đặt → Kết nối** nếu không cần.

## 12. Dữ liệu và quyền riêng tư

- Lịch sử, giá, ngân sách, MCP nằm trong `tg-studio.db` ở thư mục dữ liệu của app. Thư viện skill ở `skills/` cạnh đó.
- Bản nháp (git worktree) của task nằm trong `<repo>/.tg/worktrees/` (đã thêm vào `.git/info/exclude`).
- App không gửi dữ liệu đi đâu ngoài chính các CLI bạn đã cài.

## 13. Báo lỗi

Vào **Cài đặt → Chẩn đoán**: tab cho thấy agent tìm được ở đâu, PATH app đọc từ shell nào và nhật ký dò. Ở **Gói hỗ trợ**, chọn phần muốn gửi (đường dẫn dự án tắt mặc định) rồi bấm **Lưu gói…**: app lưu một tệp JSON vào Downloads (phiên bản, PATH, nhật ký dò, lỗi gần đây của các lượt chạy; không có khóa hay mật khẩu). **Chép tóm tắt** chép vài dòng để dán vào báo lỗi. Xem lại nội dung rồi gửi kèm khi báo lỗi.

**Cài đặt → Giới thiệu** cho biết phiên bản đang chạy, có bản mới hay không (app tự kiểm tra mỗi 6 giờ, bấm **Kiểm tra cập nhật** để kiểm ngay; **Tải về** mở trang Release), liên kết tới hướng dẫn, nhật ký thay đổi, báo lỗi, và CPU/bộ nhớ của từng lượt chạy.

## 14. Sự cố thường gặp

| Hiện tượng | Cách xử lý |
|---|---|
| Nút Chạy xám | Đọc dòng gợi ý dưới ô giao việc: thiếu yêu cầu, thiếu agent, thư mục không phải repo Git, hoặc đã chạm ngân sách ngày |
| Agent "chưa cài" dù đã cài | Mở lại app sau khi cài; bấm **Dò lại**. App lấy PATH từ login shell, nên CLI cài qua nvm/Homebrew vẫn thấy được |
| Sửa code báo không tìm thấy adapter | Cần `npx` (Node.js) để tải `claude-agent-acp` / `codex-acp` lần đầu |
| Kiro không chạy | Đăng nhập Kiro trong terminal trước (`kiro-cli login`; kiểm tra bằng `kiro-cli whoami`). Kiro chỉ dùng được với quyền **Sửa code**; chọn Kiro khi đang ở Chỉ hỏi thì app tự chuyển sang Sửa code |
| Chi phí hiện "—" | Agent không tự báo chi phí: nhập bảng giá ở **Cài đặt → Ngân sách và giá** |
