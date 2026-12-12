# Nguồn dữ liệu chương trình đào tạo (N1, R5)

Bốn chương trình của ba trường, chép từ văn bản do chính trường công bố. Ngày truy cập: 2026-12-12.

| Tệp | Chương trình | Văn bản gốc | Tín chỉ | Môn trong CSV | Thời gian |
|---|---|---|---:|---:|---|
| `vju_cse.csv` | Khoa học và Kỹ thuật máy tính (BCSE), Trường ĐH Việt Nhật – ĐHQGHN | [Quyết định 1486/QĐ-ĐHVN ngày 29/12/2023](https://cdn.vju.ac.vn/api/v1/public/wp/2025/02/1486_Ban-hanh-CTDT-Khoa-hoc-va-Ky-thuat-may-tinh-dieu-chinh-2-16.pdf) (bản quét) | 152 | 107 | 4 năm |
| `vju_emjm.csv` | Cơ điện tử thông minh và sản xuất theo phương thức Nhật Bản (MJM), bậc kỹ sư, hướng *Hệ thống cơ điện tử thông minh*, Trường ĐH Việt Nhật – ĐHQGHN | [Quyết định 493 năm 2023](https://cdn.vju.ac.vn/api/v1/public/wp/2025/02/Signed.493_Quyet-dinh-ban-hanh-CTDT-MJM-2-21.pdf) (bản quét) | 166 | 97 | 4,5 năm |
| `uet_cs.csv` | Khoa học máy tính, Trường ĐH Công nghệ – ĐHQGHN | [Trang chương trình đào tạo, đăng ngày 17/01/2024](https://uet.edu.vn/chuong-trinh-dao-tao-nganh-khoa-hoc-may-tinh-21/) | 136 | 69 | 4 năm (trang không ghi; lấy theo thời gian chuẩn bậc cử nhân) |
| `hust_it1.csv` | Khoa học máy tính (IT1), khóa K70, Trường CNTT&TT – ĐH Bách khoa Hà Nội | [Chương trình K70, bản 28/03/2025](https://soict.hust.edu.vn/wp-content/uploads/CTDT-CN.KHMT-K70-V2025.03.28.pdf) | 136 | 63 | 4 năm |

Hai chương trình VJU đã có bản mới hơn (BCSE khóa 2026: Quyết định 1278, 135 tín chỉ). Sinh viên khóa khác nên tải CTĐT của khóa mình lên bằng CSV hoặc Excel.

## Lấy nguyên từ văn bản

Mã, tên, số tín chỉ, học phần tiên quyết, môn bắt buộc hay tự chọn, và số tín chỉ tự chọn phải đạt. `core/tests/test_real_curricula.py` kiểm tra tổng tín chỉ từng chương trình và từng khối tự chọn so với con số in trong văn bản.

Giáo dục thể chất, quốc phòng – an ninh và (ở ĐHQGHN) kỹ năng bổ trợ không nằm trong tệp, vì văn bản không tính chúng vào tổng tín chỉ.

## Do dự án suy ra

1. **`derived_prereqs`**: các điều kiện không ghi trong văn bản, được thêm để lịch có nghĩa. Chúng cũng nằm trong `prereqs`. Ba loại:
   - môn "2" sau môn "1": ví dụ Vật lý 2 sau Vật lý 1, Tiếng Anh B2 sau B1. Một số cặp BCSE được văn bản của MJM ghi cho cùng mã môn;
   - thực tập và đồ án chuyên ngành sau một môn nền của ngành;
   - khóa luận sau các môn bắt buộc của ngành và thực tập.
2. **`parity`** (kỳ lẻ/chẵn): chỉ có ở HUST, suy ra từ học kỳ trong kế hoạch học tập chuẩn. Trường không cam kết chỉ mở lớp ở kỳ đó. VJU và UET không công bố kế hoạch từng kỳ nên mọi môn để `any`.
3. **`recommended_term`**: HUST lấy từ kế hoạch chuẩn. Ba chương trình còn lại chỉ ghi kỳ của khóa luận, bằng số kỳ của thời gian đào tạo.
4. **`skills`**: thẻ kỹ năng do dự án gán theo tên và mô tả môn, dùng cho gợi ý tự chọn (F4).

`benchmarks/results/n1_curricula.md` có thêm bảng kết quả khi bỏ mục 1 và 2: số kỳ tối thiểu không đổi.

## Chỗ mô hình khác văn bản

Mô hình của đề tài đếm nhóm tự chọn theo **số môn** ($m_j$), còn các trường quy định theo **số tín chỉ**. Số môn được đặt sao cho mọi cách chọn đều đủ tín chỉ.

**VJU BCSE**
- Khối thế kỷ 21: văn bản yêu cầu 4 tín chỉ từ ít nhất 2 trong 5 nhóm nhỏ. Tệp chỉ yêu cầu 2 môn, không kiểm tra điều kiện "2 nhóm".
- Tự chọn ngành: 21 tín chỉ, đặt thành 7 môn 3 tín chỉ. Bốn môn 2 tín chỉ (JPS3036, JPS3038, CSE3071, CSE3072) không đưa vào, vì 7 môn có thể không đủ 21 tín chỉ.
- INE2004 có 4 tín chỉ; chọn môn này thì tổng vượt 152.

**VJU MJM**
- Văn bản cho chọn trọn một mô-đun. Tệp cố định hướng *Hệ thống cơ điện tử thông minh*, nên các môn của mô-đun đó thành bắt buộc.
- Một số điều kiện trỏ tới mã không có trong khung (VJU2003, VJU2004, AET2014) và bị bỏ. Điều kiện MJM3011 của Sức bền vật liệu được hiểu là Cơ học kỹ thuật (MJM3012) và ghi ở `derived_prereqs`.
- AET2013 cần "VJU2004 hoặc CSE3004": dùng CSE3004, môn bắt buộc của chương trình.

**UET CS**
- "Chọn INT3131 hoặc INT3132" gộp thành một dòng INT3131, vì hai môn có cùng tín chỉ và cùng điều kiện, và khóa luận nhận môn nào cũng được.
- INT3416 là điều kiện của INT3137 và INT3419 nhưng không có trong danh sách, nên bị bỏ. Phương án thay thế khóa luận không được mô hình hóa.

**HUST IT1**
- Cả "học phần tiên quyết" và "học phần học trước" đều thành `prereqs`.
- Điều kiện ghi mã cũ được đổi sang mã đang dùng (IT1110 → IT1108, IT3010 → IT3011, IT3210 → IT3040, …). PH1110 bị bỏ vì không còn trong chương trình từ K69. MI1121 và MI1131 ghi song hành lẫn nhau; tệp chỉ giữ chiều MI1131 cần MI1121, vì kế hoạch chuẩn xếp MI1121 trước một kỳ.
- Văn bản khuyên học trọn một mô-đun 10 tín chỉ (1–3) và một mô-đun 6 tín chỉ (4–5). Tệp cho phép trộn: 2 môn 3 tín chỉ và 2 môn 2 tín chỉ từ mô-đun 1–3, 2 môn từ mô-đun 4–5. Mọi mô-đun trọn vẹn đều là một cách chọn hợp lệ.
- Kế hoạch chuẩn của trường xếp IT4653 và IT4930 sớm hơn điều kiện ghi trong cùng văn bản. Tệp theo điều kiện.
- Văn bản không có mô tả cho các mã SSH và FL mới, nên các môn này không có điều kiện.

## Quyền sử dụng

Các văn bản được trường đăng công khai. Dữ liệu chỉ dùng cho học tập và đánh giá thuật toán. Văn bản của trường là căn cứ chính thức; tệp trong kho có thể sai sót khi chép.
