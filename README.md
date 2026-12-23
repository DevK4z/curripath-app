# CurriPath

**Lập lộ trình học theo quan hệ tiên quyết của chương trình đào tạo (CTĐT).**

Tách ra từ [CodeLens](https://github.com/DevK4z/codelens), giữ nguyên lịch sử commit của các phần CurriPath.

[Website](https://devk4z.github.io/curripath-app/) · [Báo lỗi](https://github.com/DevK4z/curripath-app/issues)

## Tính năng

- **CTĐT & Hasse:** chọn một trong 4 chương trình có sẵn hoặc tải tệp `.csv`/`.xlsx` (có tệp mẫu), đánh dấu môn đã học trên sơ đồ hoặc nhập bảng điểm `.csv`/`.xlsx`, báo chu trình tiên quyết.
- **Lập lộ trình:** xếp ít học kỳ nhất theo giới hạn môn, tín chỉ, kỳ chẵn/lẻ, song hành và nhóm tự chọn; lưu lộ trình, xuất PDF.
- **Biên Pareto:** so sánh lộ trình ngắn nhất với các lộ trình chia tín chỉ đều hơn; bấm một điểm trên biểu đồ để dùng.
- **Gợi ý nghề nghiệp:** chọn kỹ năng, nhận tập môn tự chọn ít tín chỉ nhất phủ các kỹ năng đó.
- **Phân tích trượt môn:** xem trượt một môn thì tốt nghiệp chậm mấy kỳ và dùng luôn lộ trình mới.
- **Mô phỏng rủi ro:** đặt xác suất trượt cho từng môn, xem kỳ vọng số kỳ, khoảng tin cậy 95% và phân bố thời điểm tốt nghiệp.

**Không cần máy chủ.** Trang chạy nguyên API Python (`api/` và `core/`) trong trình duyệt bằng [Pyodide](https://pyodide.org) trong một Web Worker (`frontend/src/curripath/engine/`). Lần đầu tải khoảng 10 MB từ jsDelivr và PyPI. Bảng điểm, lộ trình và tài khoản chỉ nằm trong trình duyệt đang dùng.

## Cấu trúc

| Đường dẫn | Vai trò |
| --- | --- |
| [`core/`](core/) | `curripath_core`: đồ thị, Hasse, xếp lịch, biên Pareto, quy hoạch nguyên, tự chọn, phân tích trượt môn |
| [`api/`](api/) | `curripath_api`: FastAPI, tài khoản, lưu lộ trình, xuất PDF |
| [`frontend/`](frontend/) | React + Vite; giao diện ở `frontend/src/curripath/` |
| [`data/`](data/) | 4 CTĐT thật; nguồn: [`data/SOURCES.md`](data/SOURCES.md) |
| [`lean/`](lean/) | Chứng minh Lean 4: có thứ tự tô-pô ⇔ không chu trình (T1); số kỳ ≥ độ dài đường đi dài nhất (T2, cận dưới) |
| [`benchmarks/`](benchmarks/) | Thực nghiệm N1–N3, biên Pareto và kết quả |
| [`docs/`](docs/) | [`math-notes.md`](docs/math-notes.md), [`chung-minh.md`](docs/chung-minh.md) (T1–T7) |

## Chạy trên máy

Cần Python ≥ 3.11 và Node.js 22.

```bash
# Backend (tùy chọn — frontend tự chạy bằng Pyodide nếu không có API)
python3 -m venv .venv && .venv/bin/pip install -e "./core[dev]" -e "./api[dev]"
.venv/bin/uvicorn curripath_api.main:app --reload --port 8000   # http://localhost:8000/docs

# Frontend
cd frontend && npm install && npm run dev                       # http://localhost:5173
```

Muốn cài đúng phiên bản thư viện Python đã kiểm thử (cần Python 3.12), thay lệnh `pip install` ở trên bằng:

```bash
.venv/bin/pip install -r requirements.lock && .venv/bin/pip install --no-deps -e ./core -e ./api
```

Vite chuyển `/curripath-api` sang `http://localhost:8000/api`.

Hoặc dùng Docker: `docker compose up --build` (frontend ở cổng 5173, API ở 8000).

## Triển khai

- **GitHub Pages:** workflow [`deploy-pages.yml`](.github/workflows/deploy-pages.yml) build `frontend/` khi push lên `main`.
- **API dùng chung (tùy chọn):** triển khai `curripath-api` trong [`render.yaml`](render.yaml), đặt biến repo `VITE_CURRIPATH_API_URL` rồi chạy lại workflow Pages. Gói Render miễn phí xóa dữ liệu SQLite mỗi khi khởi động lại, và tài khoản mẫu `staff`/`staff123` ai cũng đăng nhập được, nên hãy đổi cả hai trước khi dùng thật. Máy chủ không phản hồi thì trang tự chuyển sang chạy trong trình duyệt.

## Kiểm thử

```bash
.venv/bin/pytest core/tests api/tests
cd frontend && npm test      # hàm xử lý dữ liệu, rồi luồng giao diện (Vitest)
cd lean && lake build
./benchmarks/run_all.sh
```
