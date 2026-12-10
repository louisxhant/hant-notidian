# hant-notidian

Quy tắc làm việc (issue, nhánh, PR, CI/CD) xem [CLAUDE.md](CLAUDE.md).

## Chạy thử

```
npm install
npm run dev      # chạy app (Electron)
npm test         # test lưu trữ
npm run build
```

Tech stack (đề xuất cho issue #2): Electron + Vite + React + TypeScript, soạn thảo bằng TipTap (Markdown), lưu file `.md` + frontmatter YAML (gray-matter). Thiết kế: [docs/design](docs/design/README.md).

## Bản web (server)

Chạy cùng code của bản desktop trong một tiến trình Node, không cần Electron (#73). Web HKB mở bản này ở `kb.hantsolo.com/notes` (louisxhant/hant-copy#97).

```
npm run build:web && npm run build:server
NOTIDIAN_WORKSPACE=/đường/dẫn/workspace npm run serve   # http://127.0.0.1:8744
```

- `src/main/core.ts` chứa mọi lệnh của `window.api`; bản desktop (`src/main/index.ts`) và server (`src/server/index.ts`) chỉ khác phần `Host`: hộp thoại, Explorer, nơi lưu dữ liệu cục bộ, gửi sự kiện.
- Trang gọi `POST api/<channel>` với `{"args": [...]}` (byte gửi dạng `{"__bytes": "<base64>"}`); ảnh và tệp đính kèm đọc qua `files/<đường dẫn>` (chỉ ảnh, PDF, văn bản và tài liệu văn phòng, có CSP `sandbox`); sự kiện đồng bộ và tiến độ nhập qua SSE `events`. Mọi URL đều tương đối nên chạy được dưới tiền tố bất kỳ.
- Thay hộp thoại: nhập CSV/Excel và Notion `.zip` thì trang tải tệp lên cùng lệnh; xuất CSV/HTML/Word/Markdown thì server trả liên kết tải một lần (`download/<token>/<tên>`, hết hạn sau 10 phút); xuất PDF thành tệp `.html` để in ra PDF từ trình duyệt.
- Không có trên web: chuyển/tạo/di chuyển workspace (workspace cố định), mở trong Explorer, xuất/nhập thư mục, nhập Obsidian vault, khôi phục snapshot.
- Server chỉ nghe `127.0.0.1` và không tự đăng nhập: phải đứng sau proxy có đăng nhập (HKB). `POST` chỉ nhận `application/json` hoặc `application/octet-stream` nên form từ trang khác không gửi được.
- Biến môi trường: `NOTIDIAN_WORKSPACE` (bắt buộc), `NOTIDIAN_DATA` (chỉ mục tìm kiếm, snapshot; mặc định `~/.local/share/notidian`), `NOTIDIAN_WEB` (thư mục trang, mặc định `../web` cạnh server), `NOTIDIAN_HOST`, `NOTIDIAN_PORT` (8744), `NOTIDIAN_USER` (tên ghi trên bình luận), `NOTIDIAN_KEY` (nếu đặt, mọi request phải có header `X-Notidian-Key` bằng giá trị này), `NOTIDIAN_MAX_BODY_MB` (200).
- Dữ liệu HKB (`NOTIDIAN_HKB_URL`, ví dụ `http://127.0.0.1:8743`; `NOTIDIAN_HKB_HOST`, ví dụ `kb.hantsolo.com`; khoá là `NOTIDIAN_HKB_KEY` hoặc `NOTIDIAN_KEY`). HKB (SQLite) là nơi lưu duy nhất của tài liệu (#86) và task (#95); không có tệp nào của HKB trên đĩa:
  - Tài liệu HKB hiện thành trang trong `HKB/`: mở là đọc từ HKB, lưu là ghi thẳng vào HKB qua API nội bộ (HKB ghi revision như mọi lần ghi). Server giữ một bản trong RAM để đọc nhanh, bám theo luồng thay đổi `/internal/notes/changes` của HKB (`src/server/hkbDocs.ts`, `src/server/hkbPages.ts`, `src/server/hkbCache.ts`).
  - Bảng tasks là database `HKB/Tasks` dựng từ bảng tasks của HKB (`src/server/hkbTasks.ts`): sửa một ô là ghi đúng ô đó vào HKB; thêm dòng là tạo task trong HKB (hỏi tên trước, vì task không xoá được từ Notes); nội dung trang task (`HKB/Tasks/task-<số>.md`) lưu thẳng vào HKB. Task nhạy cảm không bao giờ ra khỏi HKB. Xoá task, đổi cột, đổi tên bảng làm trên HKB (muốn bỏ task thì đặt trạng thái `cancelled`).
  - HKB sửa một trang, một task đang mở (MCP, `log_session`, web HKB): trang và bảng tự tải lại trong một hai giây. Nếu trang đang có chỗ chưa lưu, Notes không ghi đè: thanh phía trên trang cho xem chỗ khác nhau và chọn lấy bản HKB hay ghi đè bằng bản của mình. Với trang task, chỉ nội dung trang tính là xung đột; HKB đổi trạng thái hay ô khác thì nội dung vẫn lưu được.
  - `knowledge/journal.md` chỉ đọc. Đổi tên, xoá, icon, bình luận, lịch sử phiên bản của tài liệu và task HKB làm trên HKB.
  - Lần khởi động đầu tiên của bản này chuyển cả thư mục `HKB/` cũ trên đĩa (bản sao tài liệu, bảng `Tasks`, `Xung đột`) sang `<NOTIDIAN_DATA>/hkb-old-<thời điểm>/`, không còn gì hiện trong Notes. Trước đó, bản sao tài liệu có chỗ sửa mà mirror cũ chưa gửi thì được gửi về HKB nếu HKB vẫn giữ đúng bản nó dựa vào, và dòng task sửa chưa gửi được gửi qua một vòng cuối của mirror task cũ (các dòng trước vòng đó được giữ trong `hkb-old-…/Tasks-truoc-vong-cuoi/`; HKB lỗi thay vì từ chối thì chưa chuyển gì). Chỗ không gửi được chỉ còn trong `hkb-old-…`. Không hỏi được HKB thì chưa chuyển gì, lần khởi động sau thử lại.
- Cần Node 24 (dùng `node:sqlite`). CI tạo release `web-<sha7>` mỗi lần merge vào `main`, gồm `notidian-web-<sha7>.tar.gz` (thư mục `server/` và `web/`) và tệp `.sha256`.

## Trạng thái

Đã có: chọn và chuyển workspace, mục Thư mục ở thanh bên (mọi loại file, thư mục thu gọn sẵn, kéo thả để di chuyển, menu chuột phải; file text không phải trang sửa bằng trình soạn văn bản thuần, file khác mở bằng ứng dụng/trình xem mặc định), mở sẵn `index.md` khi vào workspace, soạn Markdown với tự lưu nguyên tử, slash menu `/`, thanh định dạng nổi, việc cần làm, ảnh/file đính kèm, liên kết `[[trang]]` và backlinks, mục lục, bình luận (`.workspace/comments/`), database dạng bảng (cột, sắp xếp, lọc), tìm kiếm Ctrl K (SQLite FTS5 ở `%LOCALAPPDATA%`), phát hiện và gộp xung đột OneDrive, thùng rác, lịch sử phiên bản (`.workspace/history/`), kiểm tra đồng bộ (đường dẫn dài, tệp chỉ có trên đám mây), màn Cài đặt, CI, toggle / callout / công thức / gạch chân / thu gọn tiêu đề và danh sách, bình luận gắn vào đoạn văn bản và nhắc tên `@`, đổi phím tắt (`.workspace/keymap.json`), chế độ tối phủ mọi màu, thông báo đồng bộ OneDrive theo thời gian thực, job CI tạo bản cài đặt (cách ký số: [docs/signing.md](docs/signing.md)).

## Tệp chỉ có trên đám mây (OneDrive Files On-Demand)

Đọc nội dung một tệp "chỉ trên đám mây" làm OneDrive tải tệp đó về máy, nên app không đọc nội dung các tệp này khi quét (#64): cây trang, mở/thêm database, tìm kiếm, watcher, backlinks, đổi tên (sửa liên kết) và snapshot hằng tuần chỉ dùng tên tệp và `stat` (kích thước, ngày sửa) — việc này không tải gì về. Tệp chỉ được tải khi người dùng mở chính tệp đó.

- Nhận diện (chỉ trên Windows, nơi khác bỏ qua): `stat` loại nhanh tệp rỗng hoặc đã có dữ liệu trên đĩa; với tệp còn lại nằm trong thư mục đồng bộ (OneDrive, thư viện SharePoint… lấy từ `SyncRootManager` trong registry), app chạy PowerShell **một lần cho mỗi thư mục/lượt quét** để đọc thuộc tính `RECALL_ON_DATA_ACCESS` (0x400000), `RECALL_ON_OPEN` (0x40000), `OFFLINE` (0x1000). Kết quả được nhớ 10 giây và xoá khi mở một trang. Mã: `src/main/cloudfiles.ts`.
- Trang chỉ trên đám mây hiện tên tệp và dấu ☁ ở thanh bên; dòng database hiện tên tệp làm tiêu đề, không có giá trị thuộc tính (ngày tạo/sửa vẫn lấy từ `stat`). Mở dòng để tải và xem.
- Tìm kiếm chỉ tìm được theo tên tệp cho tới khi tệp được tải về; lần quét sau sẽ lập chỉ mục nội dung.
- Giới hạn: đổi tên trang/thư mục không sửa liên kết bên trong tệp chỉ trên đám mây; đổi tên dòng không sửa giá trị liên kết (relation) trong tệp chỉ trên đám mây; thêm cột ID không đánh số các dòng đó, và số ID mới có thể trùng số của dòng chưa tải; rollup/công thức bỏ qua các dòng đó; xuất CSV ghi dòng trống. `schema.json` của database vẫn được đọc (cần để biết đó là database). Đổi khoá cột (`renameColumnKey`) vẫn đọc mọi dòng vì bỏ qua sẽ làm mất dữ liệu; xuất dữ liệu và chuyển workspace cũng tải mọi tệp vì người dùng chủ động yêu cầu.

Chưa kiểm chứng: `npm run dist` (bản cài đặt NSIS) mới chạy được trên Windows; trên Linux chỉ `npm run pack` chạy được. Xem issue [#17](https://github.com/louisxhant/hant-notidian/issues/17) và [#11](https://github.com/louisxhant/hant-notidian/issues/11).
