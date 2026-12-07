# CI runner

Repo hiện là **public** nên workflow dùng `runs-on: ubuntu-latest` (runner của GitHub).

## Khi repo chuyển sang private

Theo quy tắc trong [CLAUDE.md](../CLAUDE.md), phải đổi mọi workflow sang:

```yaml
runs-on: [self-hosted, bitbucket-to-github]
```

và đăng ký runner như sau (cần quyền admin repo):

1. GitHub → repo → Settings → Actions → Runners → **New self-hosted runner**, chọn hệ điều hành của máy chạy runner, làm theo lệnh tải và `config` mà GitHub hiển thị (token chỉ dùng một lần, hết hạn sau vài phút).
2. Ở bước `config`, thêm nhãn: `./config.sh --url https://github.com/louisxhant/hant-notidian --token <TOKEN> --labels bitbucket-to-github`
   (Windows: `config.cmd` với cùng tham số).
3. Cài thành service để chạy nền: `./svc.sh install && ./svc.sh start` (Windows: `svc install` rồi `svc start` hoặc chạy `run.cmd`).
4. Máy runner cần Node 24 và git. Kiểm tra runner hiện `Idle` với nhãn `self-hosted`, `bitbucket-to-github` trong trang Runners.
5. Đổi `runs-on` trong `.github/workflows/*.yml` rồi mở PR để CI chạy thử.
