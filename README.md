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

Chưa kiểm chứng: `npm run dist` (bản cài đặt NSIS) mới chạy được trên Windows; trên Linux chỉ `npm run pack` chạy được. Xem issue [#17](https://github.com/louisxhant/hant-notidian/issues/17) và [#11](https://github.com/louisxhant/hant-notidian/issues/11).
