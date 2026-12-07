# Thiết kế: App ghi chú desktop kiểu Notion – lưu local trên OneDrive

Canvas gốc: https://claude.ai/artifact/H6GrUBqRJsjA9uXfC7Tcm7 (nguồn sự thật cho giao diện; tài liệu này tóm tắt để implement).

## Mô hình lưu trữ (giả định)

- Workspace = 1 thư mục trong OneDrive.
- Mỗi trang = 1 file `.md` (frontmatter YAML cho thuộc tính).
- Database = thư mục: `schema.json` + mỗi dòng 1 file `.md`.
- Ảnh/đính kèm trong `assets/`.
- Cấu hình, bình luận, bản xung đột nằm trong `.workspace/` (`comments/`, `conflicts/`); bình luận không ghi vào file `.md`.
- Chỉ mục tìm kiếm (SQLite) để ở `%LOCALAPPDATA%`, KHÔNG đồng bộ → tránh xung đột file nhị phân.
- App không gọi API OneDrive; chỉ ghi file, OneDrive tự đồng bộ.
- Xung đột do OneDrive tạo bản `-TÊNMÁY` → app phát hiện và cho gộp.
- Ghi file: debounce 1,5 giây, ghi file tạm rồi đổi tên đè file cũ.
- Trạng thái mở/đóng toggle, heading thu gọn lưu theo máy, không ghi vào `.md`.

## Màn hình

| # | Màn hình | File canvas |
|---|----------|-------------|
| 0 | Chọn thư mục workspace trên OneDrive | `Onboarding` |
| 1 | Trình soạn thảo trang | `Main` |
| 1a | Menu chuyển workspace | `WorkspaceSwitcher` |
| 2 | Database – dạng bảng | `Database` |
| 2a | Tạo database mới | `NewDatabase` |
| 2b | Cài đặt database | `DatabaseSettings` |
| 3 | Cài đặt lưu trữ & xử lý xung đột OneDrive | `Sync` |
| 3a | Cài đặt – Giao diện | `SettingsAppearance` |
| 3b | Cài đặt – Trình soạn thảo | `SettingsEditor` |
| 3c | Cài đặt – Phím tắt | `SettingsShortcuts` |
| 3d | Cài đặt – Xuất / nhập dữ liệu | `SettingsData` |

## Trình soạn thảo (màn 1)

- Bố cục: sidebar (workspace, tìm kiếm Ctrl K, nhật ký hôm nay, trang mới, cây trang, danh sách database, cài đặt & đồng bộ, thùng rác, trạng thái OneDrive) · nội dung · cột phải (bình luận, mục lục, liên kết ngược).
- Header trang: icon, tiêu đề, thuộc tính (trạng thái, thẻ, cập nhật, đường dẫn file); nút Mở trong Explorer, Lịch sử phiên bản, Bình luận.
- Block: văn bản, H1–H3, danh sách chấm/số, việc cần làm, toggle, danh sách và tiêu đề thu gọn, trích dẫn, đường kẻ, callout, khối code (chọn ngôn ngữ, sao chép), công thức toán, ảnh, file đính kèm, bảng (database inline), liên kết trang `[[`, mục lục.
- Thanh định dạng nổi: kiểu văn bản, đậm, nghiêng, gạch chân, gạch ngang, code nội dòng, liên kết, màu chữ, bình luận.
- Slash menu `/` nhóm: Cơ bản, Code & phương tiện, Nâng cao.
- Bình luận theo vùng chọn hoặc cả trang; trả lời, xử lý, mở lại.

## Token thiết kế (từ canvas)

- Font: Inter (UI), JetBrains Mono (code, đường dẫn).
- Màu: chữ `#1F1E1C`, chữ phụ `#5E5B56`, nền sidebar `#F4F3F0`, viền `#E6E3DE`, nhấn `#2456B8` (tuỳ chọn `#1F1E1C`, `#0F766E`, `#B4531B`), highlight bình luận `#FCEFC7`/`#E0A100`.
- Bo góc 6–12px, vùng bấm tối thiểu 36–44px, a11y: dùng `button`/`a`/`label` thật, `aria-label` cho nút icon.

## Implement

Xem issue implement: louisxhant/hant-notidian#2.
