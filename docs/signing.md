# Ký số bản cài đặt Windows

Job `installer` trong `.github/workflows/ci.yml` chạy `npm run dist` trên Windows và đưa `Notidian-Setup-<phiên bản>.exe` lên mục Artifacts của lần chạy CI (giữ 3 ngày). Job chỉ chạy khi bấm **Actions → CI → Run workflow** (thường chọn nhánh `main`; chọn nhánh khác thì được bộ cài của nhánh đó, bản web của nhánh đó không phát hành); merge vào `main` không build bộ cài.

- **Chưa có chứng chỉ**: bản cài đặt vẫn build được nhưng **không ký**; Windows SmartScreen sẽ cảnh báo "nhà phát hành không xác định".
- **Có chứng chỉ**: electron-builder tự ký khi thấy hai biến môi trường `CSC_LINK` (tệp `.pfx`) và `CSC_KEY_PASSWORD`. Workflow lấy chúng từ GitHub Secrets `WIN_CSC_LINK` và `WIN_CSC_KEY_PASSWORD`.

## Quyết định hiện tại

App dùng cá nhân nên **không ký số**: bản cài đặt chạy bình thường, chỉ hiện cảnh báo SmartScreen một lần (chọn *More info* → *Run anyway*). Phần bên dưới chỉ cần khi sau này muốn phát hành cho người khác.

## Cách bật ký số

1. Mua chứng chỉ ký mã (code signing) từ một CA, xuất ra tệp `.pfx` có mật khẩu.
2. Mã hoá tệp thành base64 một dòng: PowerShell `[Convert]::ToBase64String([IO.File]::ReadAllBytes("cert.pfx"))`.
3. GitHub → repo → Settings → Secrets and variables → Actions → New repository secret:
   - `WIN_CSC_LINK` = chuỗi base64 ở trên
   - `WIN_CSC_KEY_PASSWORD` = mật khẩu của tệp `.pfx`
4. Bấm Run workflow. Dòng `signing` trong log của bước *Build installer* cho biết đã ký.

Không bao giờ commit tệp `.pfx` hoặc mật khẩu vào Git. PR từ fork không nhận được secrets nên luôn build không ký.
