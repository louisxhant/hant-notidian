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

Đã có: chọn workspace, cây trang, soạn Markdown với tự lưu nguyên tử, slash menu `/`, bình luận (lưu ở `.workspace/comments/`), database dạng bảng, tìm kiếm Ctrl K (SQLite FTS5 ở `%LOCALAPPDATA%`), phát hiện và gộp xung đột OneDrive, màn Cài đặt (giao diện, editor, phím tắt, xuất/nhập).

Chưa có: xem issue [#9](https://github.com/louisxhant/hant-notidian/issues/9).
