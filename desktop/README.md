# CurriPath cho máy tính

Ứng dụng cho macOS, Windows và Linux. Nó mở đúng giao diện của trang web trong một cửa sổ riêng và chạy cùng mã Python (`core/`, `api/`) bằng Pyodide đóng kèm, nên dùng được khi không có mạng. Tài khoản và lộ trình chỉ lưu trên máy.

## Dựng

Cần Node.js 22 trở lên. Chạy trong thư mục `desktop/`:

```bash
(cd ../frontend && npm ci)
npm ci
npm run dist                  # hệ điều hành đang dùng
npm run dist -- --mac --win --linux   # cả ba, dựng được trên macOS
```

Kết quả nằm ở `release/`:

| Hệ điều hành | Tệp |
|---|---|
| macOS (Apple silicon) | `CurriPath-1.0.0-mac-arm64.dmg` |
| macOS (Intel) | `CurriPath-1.0.0-mac-x64.dmg` |
| Windows 10 trở lên, 64 bit | `CurriPath-1.0.0-win-x64.exe` |
| Ubuntu, Debian | `CurriPath-1.0.0-linux-amd64.deb` |
| Linux khác, 64 bit | `CurriPath-1.0.0-linux-x86_64.AppImage` |

Khi sửa giao diện hoặc mã Python: `npm run prepare-app && npm start`.

## Lần mở đầu tiên

Các gói chưa có chữ ký số của nhà phát hành nên hệ điều hành sẽ cảnh báo:

- **macOS:** mở một lần cho máy báo chặn, rồi vào System Settings, Privacy & Security, chọn Open Anyway.
- **Windows:** ở hộp thoại SmartScreen, chọn More info rồi Run anyway.
- **Linux (AppImage):** cho phép tệp chạy bằng `chmod +x`. Trên Ubuntu nên dùng gói `.deb`.

Chỉ làm vậy với tệp bạn tự dựng hoặc lấy từ kho mã này.

## Kiểm thử

`npm run smoke -- <tệp chạy>` mở ứng dụng đã đóng gói khi bị chặn mạng, lập lộ trình, xuất PDF, đóng rồi mở lại để kiểm tra dữ liệu còn nguyên. Workflow [`desktop.yml`](../.github/workflows/desktop.yml) làm việc này trên cả ba hệ điều hành.

## Cấu trúc

| Đường dẫn | Nội dung |
|---|---|
| `main.mjs` | Cửa sổ, menu và giao thức `app://` phục vụ tệp đóng kèm |
| `scripts/fetch-engine.mjs` | Gom Pyodide và gói Python vào `engine/`, có so mã băm |
| `scripts/build-web.mjs` | Dựng `frontend/` vào `web/` |
| `electron-builder.yml` | Cấu hình đóng gói |
