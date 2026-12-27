<div align="center">

# CurriPath

**Lập lộ trình học ngắn nhất theo quan hệ tiên quyết của chương trình đào tạo**

[![CI](https://github.com/DevK4z/curripath-app/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/DevK4z/curripath-app/actions/workflows/ci.yml)
[![Deploy](https://github.com/DevK4z/curripath-app/actions/workflows/deploy-pages.yml/badge.svg?branch=main)](https://github.com/DevK4z/curripath-app/actions/workflows/deploy-pages.yml)
![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![Lean 4](https://img.shields.io/badge/Lean-4.14-5C2D91)

[**Dùng thử**](https://curripath.vercel.app) · [Báo cáo (PDF)](submission/report/main.pdf) · [Chứng minh](docs/chung-minh.md) · [Báo lỗi](https://github.com/DevK4z/curripath-app/issues)

<img src="docs/screenshots/lo-trinh.png" alt="Lộ trình 8 học kỳ của ngành Khoa học và Kỹ thuật máy tính, trạng thái tối ưu" width="860">

</div>

CurriPath trả lời ba câu hỏi của sinh viên: còn ít nhất bao nhiêu học kỳ, nên chọn môn tự chọn nào, và trượt một môn thì tốt nghiệp chậm mấy kỳ. Mỗi lộ trình đi kèm cận dưới và cận trên, nên người dùng biết lộ trình đó **đã được chứng minh là ngắn nhất hay chưa**.

Đây là bài tập lớn học phần Toán rời rạc (Đề tài 05), Trường Đại học Việt Nhật – ĐHQGHN.

## Tính năng

| Chức năng | Mô tả |
|---|---|
| **Chương trình đào tạo** | 4 chương trình có sẵn của VJU, UET và HUST, hoặc tải tệp `.csv`/`.xlsx`. Phát hiện vòng tiên quyết, vẽ sơ đồ Hasse, nhập bảng điểm. |
| **Lập lộ trình** | Ít học kỳ nhất theo giới hạn số môn, tín chỉ, kỳ chẵn/lẻ, môn song hành và nhóm tự chọn. Lưu lộ trình, xuất PDF. |
| **Biên Pareto** | So sánh số học kỳ với độ đều của tín chỉ mỗi kỳ; bấm một điểm trên biểu đồ để dùng lộ trình đó. |
| **Gợi ý nghề nghiệp** | Chọn kỹ năng, nhận tập môn tự chọn ít tín chỉ nhất phủ các kỹ năng đó. |
| **Phân tích trượt môn** | Tính số kỳ bị chậm và xếp lại lộ trình; xếp hạng các môn gây trễ nhiều nhất. Mô phỏng rủi ro bằng Monte Carlo (trung bình, P90); khi còn không quá 12 môn, giải MDP chính xác và gợi ý môn nên đăng ký kỳ tới. |

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/hasse.png" alt="Sơ đồ Hasse của chương trình đào tạo"></td>
    <td width="50%"><img src="docs/screenshots/nghe-nghiep.png" alt="Gợi ý môn tự chọn theo kỹ năng"></td>
  </tr>
  <tr>
    <td align="center">Sơ đồ tiên quyết</td>
    <td align="center">Gợi ý theo kỹ năng</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/pareto.png" alt="Biên Pareto giữa số học kỳ và độ lệch tín chỉ"></td>
    <td><img src="docs/screenshots/truot-mon.png" alt="Phân tích tác động khi trượt môn"></td>
  </tr>
  <tr>
    <td align="center">Biên Pareto</td>
    <td align="center">Phân tích trượt môn</td>
  </tr>
</table>

## Bắt đầu nhanh

**Không cần cài đặt:** mở <https://curripath.vercel.app>. Trang dùng được ngay; phần tính toán (khoảng 10 MB ở lần đầu) tải ở nền, lệnh bấm sớm sẽ tự chạy khi tải xong.

**Ứng dụng máy tính (macOS, Windows, Linux):** tải ở [Releases](https://github.com/DevK4z/curripath-app/releases/tag/desktop-v1.0.0), chạy được khi không có mạng. Cách tự dựng bộ cài ở [`desktop/`](desktop/README.md).

**Docker:**

```bash
git clone https://github.com/DevK4z/curripath-app.git && cd curripath-app
docker compose up --build
```

Giao diện ở <http://localhost:5173>, tài liệu API ở <http://localhost:8000/docs>.

**Chạy để phát triển** (Python 3.11 trở lên, Node.js 22):

```bash
# API
python3 -m venv .venv
.venv/bin/pip install -e "./core[dev]" -e "./api[dev]"
.venv/bin/uvicorn curripath_api.main:app --reload --port 8000

# Giao diện, ở cửa sổ dòng lệnh khác
cd frontend && npm install && npm run dev
```

<details>
<summary>Cài đúng phiên bản thư viện đã kiểm thử (Python 3.12)</summary>

```bash
.venv/bin/pip install -r requirements.lock
.venv/bin/pip install --no-deps -e ./core -e ./api
```

</details>

## Kiến trúc

```mermaid
flowchart LR
    UI["Giao diện<br/>React, Cytoscape.js"]
    API["API<br/>FastAPI, SQLite"]
    CORE["curripath_core<br/>Python thuần"]
    UI -->|"HTTP, hoặc Pyodide trong trình duyệt"| API --> CORE
```

- Lõi thuật toán không gọi bộ giải hay thư viện đồ thị ngoài; CI kiểm tra điều này.
- Trên trang web, chính API và lõi Python chạy trong trình duyệt nhờ [Pyodide](https://pyodide.org). Bảng điểm, lộ trình và tài khoản chỉ nằm trong trình duyệt đó.

| Thư mục | Nội dung |
|---|---|
| [`core/`](core/) | Đồ thị, Hasse, xếp lịch, biên Pareto, quy hoạch nguyên, trượt môn, MDP |
| [`api/`](api/) | FastAPI, tài khoản, lưu lộ trình, xuất PDF |
| [`frontend/`](frontend/) | Giao diện React và Vite |
| [`data/`](data/) | 4 chương trình đào tạo, kèm [nguồn và chỗ mô hình khác văn bản](data/SOURCES.md) |
| [`lean/`](lean/) | Chứng minh bằng Lean 4 |
| [`benchmarks/`](benchmarks/) | Thực nghiệm và [kết quả](benchmarks/results/) |
| [`docs/`](docs/) | [Đặc tả toán học](docs/math-notes.md), [chứng minh T1–T7](docs/chung-minh.md) |
| [`submission/`](submission/) | Báo cáo, slide và hồ sơ nộp |

## Kết quả kiểm chứng

| Hạng mục | Kết quả |
|---|---|
| 4 chương trình × 3 mức giới hạn | Chứng minh được số kỳ tối ưu ở cả 12 cấu hình |
| 3.300 đồ thị sinh ngẫu nhiên | Nhánh cận đúng tối ưu 3.300/3.300 |
| Rút gọn Hasse, 5.000 đỉnh và 25.000 cạnh | 0,015 giây, nhanh hơn NetworkX 441,6 lần |
| Độ phủ nhánh của lõi | Khoảng 94% (CI yêu cầu ít nhất 85%) |
| Lean 4, không `sorry` | Có thứ tự tô pô ⇔ không có chu trình; số kỳ ≥ độ dài đường đi dài nhất |

Thời gian đo trên macOS arm64, Python 3.12. Cách đo và số liệu đầy đủ nằm ở [`benchmarks/results/`](benchmarks/results/).

## Kiểm thử

```bash
.venv/bin/pytest core/tests api/tests   # lõi và API
(cd frontend && npm test)               # giao diện
(cd lean && lake build)                 # chứng minh, cần cài elan
./benchmarks/run_all.sh                 # chạy lại thực nghiệm
```

Sau khi sửa `data/` hoặc câu trả lời của API, chạy `.venv/bin/python frontend/scripts/make_catalog.py` để cập nhật danh mục nhúng sẵn trong trang; kiểm thử API báo lỗi nếu quên.

## Triển khai

- **Trang tĩnh:** [`deploy-pages.yml`](.github/workflows/deploy-pages.yml) tự triển khai lên GitHub Pages khi `main` thay đổi. Bản chính ở <https://curripath.vercel.app> được đưa lên Vercel bằng tay từ cùng bản dựng.
- **API dùng chung (tùy chọn):** triển khai theo [`render.yaml`](render.yaml), đặt biến `VITE_CURRIPATH_API_URL` của kho rồi chạy lại workflow. Khi máy chủ không phản hồi, trang tự chuyển sang chạy trong trình duyệt.

> [!WARNING]
> Trước khi chạy máy chủ thật, hãy đặt `CURRIPATH_JWT_SECRET` và đổi mật khẩu các tài khoản mẫu, vì mật khẩu của chúng là công khai. Gói Render miễn phí xóa dữ liệu SQLite mỗi khi khởi động lại.

## Giới hạn

- Lộ trình chỉ là gợi ý. Mô hình không xét thời khóa biểu, sĩ số hay quy chế riêng của từng trường.
- Dữ liệu được chép từ văn bản công khai và có thể sai sót; văn bản của trường là căn cứ chính thức.
- Thẻ kỹ năng do dự án tự gán, còn xác suất trượt môn do người dùng giả định.

## Thành viên

<table>
  <tr>
    <td align="center"><a href="https://github.com/DevK4z"><img src="https://github.com/DevK4z.png?size=96" width="64" alt=""><br>DevK4z</a></td>
    <td align="center"><a href="https://github.com/AlexVN-dev"><img src="https://github.com/AlexVN-dev.png?size=96" width="64" alt=""><br>AlexVN-dev</a></td>
    <td align="center"><a href="https://github.com/minttk"><img src="https://github.com/minttk.png?size=96" width="64" alt=""><br>minttk</a></td>
    <td align="center"><a href="https://github.com/NguyenHienn2705"><img src="https://github.com/NguyenHienn2705.png?size=96" width="64" alt=""><br>NguyenHienn2705</a></td>
  </tr>
</table>

## Đóng góp

Tạo nhánh từ `main`, chạy các kiểm thử ở trên rồi mở pull request. Mỗi pull request cần CI đạt và ít nhất một thành viên khác duyệt.

Kho được tách từ [CodeLens](https://github.com/DevK4z/codelens) và chưa kèm giấy phép mã nguồn mở.
