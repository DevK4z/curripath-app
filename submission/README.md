# Hồ sơ nộp — Đề tài 05 CurriPath

| Hạng mục (mục 1.6) | Tệp / địa chỉ | Trạng thái |
|---|---|---|
| Báo cáo PDF theo Phụ lục A | `report/main.pdf` (nguồn `report/main.tex`) | Cần điền thông tin nhóm (các macro `\lop` đến `\msD` trong `main.tex`), Phụ lục B, C |
| Mã nguồn: link Git, bản nén, thẻ v1.0 | <https://github.com/DevK4z/curripath-app>; bản nén: <https://github.com/DevK4z/curripath-app/archive/refs/tags/v1.0.zip> | Thẻ v1.0 trỏ vào bản trước MDP, Lean T2, biên Pareto, định mức tự chọn theo tín chỉ, xếp hạng môn găng và giao diện mới; cần gắn thẻ mới (ví dụ v1.1) khi chốt hồ sơ |
| Sản phẩm chạy được, tài khoản demo | <https://devk4z.github.io/curripath-app/> (`student`, `staff`; mật khẩu ở Phụ lục A) | Có |
| Video ≤ 5 phút | Kịch bản `video-demo-script.md` (4:30), tệp thử trong `demo/` | **Chưa có trong kho**; cần quay theo kịch bản mới (giao diện bảng học kỳ, quét môn găng, MDP có P90, hai định lý Lean) |
| Slide bảo vệ | `slides/slides.pdf`, 18 slide (nguồn `slides/slides.tex`) | Cần điền tên nhóm |
| Bảng phân công có chữ ký | `bang-phan-cong.md` | **Chưa điền, chưa ký** |
| Phiếu đăng ký đề tài (Phụ lục B của bộ đề) | `phieu-dang-ky.pdf` | **Chưa điền, chưa ký** |
| Đề cương 2–3 trang (giai đoạn 1, mục 1.3) | – | **Chưa có trong kho** |
| Khai báo dùng AI (mục 1.8) | Phụ lục C của báo cáo | Cần nhóm xác nhận |

## Biên dịch

- Máy: `cd report && tectonic main.tex`; `cd slides && tectonic slides.tex`.
- Overleaf (chưa thử): chọn trình biên dịch **XeLaTeX**. Báo cáo: tải **nội dung bên trong** `report/` lên thành một dự án. Slide: tạo dự án khác gồm `slides.tex` và thư mục `images/` (chép từ `report/images/`).
- Số liệu đổi thì chạy `python3 report/gen_tables.py` (đọc `../benchmarks/results/`). Bảng N1 rút gọn (slide), N3 và biểu đồ được gõ trực tiếp trong `.tex`, cần sửa tay.
- Báo cáo hiện có 40 trang, đúng mức tối đa (đề cho 25–40); trang cuối còn trống khoảng nửa trang. Các chương nối tiếp nhau trên cùng trang để không vượt giới hạn.

## Nguồn số liệu

| Số liệu | Lấy từ |
|---|---|
| N1–N3, M4, biên Pareto | `benchmarks/results/` |
| Kiểm thử đột biến, giới hạn MDP, đối chiếu xếp hạng môn găng với N1 | `docs/math-notes.md` |
| Số kiểm thử (154 lõi, 16 API, 23 và 13 giao diện), độ phủ (khoảng 94,3%, có thể lệch nhẹ giữa các lần chạy vì Hypothesis sinh ngẫu nhiên), tiên đề Lean | `pytest`, `npm test` trên commit `c7e3802` ngày 24/12/2026; CI chạy lại trên pull request |
| Ví dụ mô phỏng 8,96 kỳ | Sản phẩm: BCSE, 7 môn / 22 TC, VJU2030 trượt 30%, môn khác 5%, 1.000 kịch bản, seed 2026 |
| Ví dụ MDP chính xác 2,94 kỳ | Sản phẩm: HUST IT1, đã học hết kỳ 6 theo kế hoạch chuẩn, còn 11 môn, IT3940 trượt 30%, môn khác 5%, cùng số kịch bản và seed |
| Ảnh giao diện | `docs/screenshots/` (năm ảnh đầu); `tab4-mdp.png`, `tab4-xep-hang.png` chụp từ trang đang chạy ngày 24/12/2026 |
