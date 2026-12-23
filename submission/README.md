# Hồ sơ nộp — Đề tài 05 CurriPath

| Hạng mục (mục 1.6) | Tệp / địa chỉ | Trạng thái |
|---|---|---|
| Báo cáo PDF theo Phụ lục A | `report/main.pdf` (nguồn `report/main.tex`) | Cần điền thông tin nhóm, Phụ lục B, C |
| Mã nguồn: link Git, bản nén, thẻ v1.0 | <https://github.com/DevK4z/curripath-app>; bản nén: <https://github.com/DevK4z/curripath-app/archive/refs/tags/v1.0.zip> | Thẻ v1.0 trỏ vào bản trước MDP và Lean T2; cần gắn thẻ mới (ví dụ v1.1) khi chốt hồ sơ |
| Sản phẩm chạy được, tài khoản demo | <https://devk4z.github.io/curripath-app/> (`student`, `staff`; mật khẩu ở Phụ lục A) | Có |
| Video ≤ 5 phút | Kịch bản `video-demo-script.md` (4:30), tệp thử trong `demo/` | **Chưa có trong kho**; cần quay theo kịch bản mới (có phần MDP và hai định lý Lean) |
| Slide bảo vệ | `slides/slides.pdf` (nguồn `slides/slides.tex`) | Cần điền tên nhóm |
| Bảng phân công có chữ ký | `bang-phan-cong.md` | **Chưa điền, chưa ký** |
| Phiếu đăng ký đề tài (Phụ lục B của bộ đề) | `phieu-dang-ky.pdf` | **Chưa điền, chưa ký** |
| Đề cương 2–3 trang (giai đoạn 1, mục 1.3) | – | **Chưa có trong kho** |
| Khai báo dùng AI (mục 1.8) | Phụ lục C của báo cáo | Cần nhóm xác nhận |

## Biên dịch

- Máy: `cd report && tectonic main.tex`; `cd slides && tectonic slides.tex`.
- Overleaf (chưa thử): chọn trình biên dịch **XeLaTeX**. Báo cáo: tải **nội dung bên trong** `report/` lên thành một dự án. Slide: tạo dự án khác gồm `slides.tex` và thư mục `images/` (chép từ `report/images/`).
- Số liệu đổi thì chạy `python3 report/gen_tables.py` (đọc `../benchmarks/results/`). Bảng N1 rút gọn, N3 và biểu đồ được gõ trực tiếp trong `.tex`, cần sửa tay.
- Báo cáo hiện có 38 trang (đề cho 25–40). Các chương nối tiếp nhau trên cùng trang để không vượt giới hạn.

## Nguồn số liệu

| Số liệu | Lấy từ |
|---|---|
| N1–N3, M4 | `benchmarks/results/` |
| Kiểm thử đột biến, giới hạn MDP | `docs/math-notes.md` |
| Số kiểm thử, độ phủ (93,24%), tiên đề Lean | CI của commit `edc9279` trên `main` |
| Ví dụ mô phỏng 9,13 kỳ | Sản phẩm: BCSE, 7 môn / 22 TC, VJU2030 trượt 30%, môn khác 5%, 1.000 kịch bản, seed 2026 |
