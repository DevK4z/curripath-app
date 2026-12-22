# Hồ sơ nộp — Đề tài 05 CurriPath

| Hạng mục (mục 1.6) | Tệp / địa chỉ | Trạng thái |
|---|---|---|
| Báo cáo PDF theo Phụ lục A | `report/main.pdf` (nguồn `report/main.tex`) | Cần điền thông tin nhóm, Phụ lục B, C |
| Mã nguồn: link Git, bản nén, thẻ v1.0 | <https://github.com/DevK4z/curripath-app> | **Chưa có thẻ v1.0 và bản nén** |
| Sản phẩm chạy được, tài khoản demo | <https://devk4z.github.io/curripath-app/> (`student`, `staff`; mật khẩu ở Phụ lục A) | Có |
| Video ≤ 5 phút | `video-demo-script.md`, `demo/chu-trinh.csv` | **Chưa quay** |
| Slide bảo vệ | `slides/slides.pdf` (nguồn `slides/slides.tex`) | Cần điền tên nhóm |
| Bảng phân công có chữ ký | `bang-phan-cong.md` | **Chưa điền, chưa ký** |
| Khai báo dùng AI (mục 1.8) | Phụ lục C của báo cáo | Cần nhóm xác nhận |

## Biên dịch

- Máy: `cd report && tectonic main.tex`; `cd slides && tectonic slides.tex`.
- Overleaf (chưa thử): chọn trình biên dịch **XeLaTeX**. Báo cáo: tải **nội dung bên trong** `report/` lên thành một dự án. Slide: tạo dự án khác gồm `slides.tex` và thư mục `images/` (chép từ `report/images/`).
- Số liệu đổi thì chạy `python3 report/gen_tables.py` (đọc `../benchmarks/results/`). Bảng N1 rút gọn, N3 và biểu đồ được gõ trực tiếp trong `.tex`, cần sửa tay.
