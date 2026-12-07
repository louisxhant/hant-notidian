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

Đã có: chọn và chuyển workspace, cây trang, soạn Markdown với tự lưu nguyên tử, slash menu `/`, thanh định dạng nổi, việc cần làm, ảnh/file đính kèm, liên kết `[[trang]]` và backlinks, mục lục, bình luận (`.workspace/comments/`), database dạng bảng (cột, sắp xếp, lọc), tìm kiếm Ctrl K (SQLite FTS5 ở `%LOCALAPPDATA%`), phát hiện và gộp xung đột OneDrive, thùng rác, lịch sử phiên bản (`.workspace/history/`), nhật ký hôm nay, kiểm tra đồng bộ (đường dẫn dài, tệp chỉ có trên đám mây), màn Cài đặt, CI.

Chưa có: xem issue [#17](https://github.com/louisxhant/hant-notidian/issues/17).
