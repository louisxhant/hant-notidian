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

## Trạng thái

Đã có: chọn và chuyển workspace, cây trang, soạn Markdown với tự lưu nguyên tử, slash menu `/`, thanh định dạng nổi, việc cần làm, ảnh/file đính kèm, liên kết `[[trang]]` và backlinks, mục lục, bình luận (`.workspace/comments/`), database dạng bảng (cột, sắp xếp, lọc), tìm kiếm Ctrl K (SQLite FTS5 ở `%LOCALAPPDATA%`), phát hiện và gộp xung đột OneDrive, thùng rác, lịch sử phiên bản (`.workspace/history/`), nhật ký hôm nay, kiểm tra đồng bộ (đường dẫn dài, tệp chỉ có trên đám mây), màn Cài đặt, CI, toggle / callout / công thức / gạch chân / thu gọn tiêu đề và danh sách, bình luận gắn vào đoạn văn bản và nhắc tên `@`, đổi phím tắt (`.workspace/keymap.json`), chế độ tối phủ mọi màu, thông báo đồng bộ OneDrive theo thời gian thực, job CI tạo bản cài đặt (cách ký số: [docs/signing.md](docs/signing.md)).

## Tệp chỉ có trên đám mây (OneDrive Files On-Demand)

Đọc nội dung một tệp "chỉ trên đám mây" làm OneDrive tải tệp đó về máy, nên app không đọc nội dung các tệp này khi quét (#64): cây trang, mở/thêm database, tìm kiếm, watcher, backlinks, đổi tên (sửa liên kết) và snapshot hằng tuần chỉ dùng tên tệp và `stat` (kích thước, ngày sửa) — việc này không tải gì về. Tệp chỉ được tải khi người dùng mở chính tệp đó.

- Nhận diện (chỉ trên Windows, nơi khác bỏ qua): `stat` loại nhanh tệp rỗng hoặc đã có dữ liệu trên đĩa; với tệp còn lại nằm trong thư mục đồng bộ (OneDrive, thư viện SharePoint… lấy từ `SyncRootManager` trong registry), app chạy PowerShell **một lần cho mỗi thư mục/lượt quét** để đọc thuộc tính `RECALL_ON_DATA_ACCESS` (0x400000), `RECALL_ON_OPEN` (0x40000), `OFFLINE` (0x1000). Kết quả được nhớ 10 giây và xoá khi mở một trang. Mã: `src/main/cloudfiles.ts`.
- Trang chỉ trên đám mây hiện tên tệp và dấu ☁ ở thanh bên; dòng database hiện tên tệp làm tiêu đề, không có giá trị thuộc tính (ngày tạo/sửa vẫn lấy từ `stat`). Mở dòng để tải và xem.
- Tìm kiếm chỉ tìm được theo tên tệp cho tới khi tệp được tải về; lần quét sau sẽ lập chỉ mục nội dung.
- Giới hạn: đổi tên trang/thư mục không sửa liên kết bên trong tệp chỉ trên đám mây; đổi tên dòng không sửa giá trị liên kết (relation) trong tệp chỉ trên đám mây; thêm cột ID không đánh số các dòng đó, và số ID mới có thể trùng số của dòng chưa tải; rollup/công thức bỏ qua các dòng đó; xuất CSV ghi dòng trống. `schema.json` của database vẫn được đọc (cần để biết đó là database). Đổi khoá cột (`renameColumnKey`) vẫn đọc mọi dòng vì bỏ qua sẽ làm mất dữ liệu; xuất dữ liệu và chuyển workspace cũng tải mọi tệp vì người dùng chủ động yêu cầu.

Chưa kiểm chứng: `npm run dist` (bản cài đặt NSIS) mới chạy được trên Windows; trên Linux chỉ `npm run pack` chạy được. Xem issue [#17](https://github.com/louisxhant/hant-notidian/issues/17) và [#11](https://github.com/louisxhant/hant-notidian/issues/11).
