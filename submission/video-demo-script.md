# Kịch bản video demo: 3:32 (đề cho phép ≤ 5 phút)

Video đã dựng theo đúng bảng dưới đây. Hình ứng dụng chụp từ sản phẩm chạy trên máy ngày 25/12/2026, mọi con số trên màn hình do chương trình tính ra. Lời đọc hiện là giọng máy (giọng Linh của macOS); nhóm có thể đọc lại theo cột cuối.

## Phân cảnh

| Mốc | Màn hình và thao tác | Lời thuyết minh |
|---|---|---|
| 0:00 | 111 tấm thẻ môn học nằm lộn xộn; hiện câu hỏi | "Chương trình Khoa học và Kỹ thuật máy tính có 111 học phần. Học môn nào trước, môn nào sau, để ra trường sớm nhất?" |
| 0:09 | 46 môn có ràng buộc tự xếp thành sơ đồ 4 tầng, vẽ 39 cạnh; hiện tên CurriPath | "CurriPath xếp lịch học theo quan hệ tiên quyết, và cho biết lịch đó đã được chứng minh là ngắn nhất hay chưa." |
| 0:17 | **Thẻ CTĐT & Hasse**, chương trình VJU BCSE | "Đây là sơ đồ Hasse của ngành này: 39 quan hệ tiên quyết, xếp thành 4 tầng." |
| 0:24 | Rê chuột vào *Khóa luận tốt nghiệp* | "Rê chuột vào Khóa luận tốt nghiệp, cả chuỗi môn phải học trước sáng lên." |
| 0:30 | **Nhập bảng điểm** → **Chọn tệp bảng điểm**, chọn `bang-diem.csv` | "Nhập bảng điểm từ tệp. Hệ thống nhận 4 môn đã đạt, còn môn chưa đạt, mã lạ và điểm không đọc được đều được báo riêng." |
| 0:40 | **Tải CTĐT riêng** → **Chọn tệp để xem thử**, chọn `ctdt-rieng.csv` | "Có thể tải lên chương trình riêng. Tệp này hợp lệ: 6 học phần, sơ đồ hiện ra ngay." |
| 0:48 | **Chọn tệp để xem thử**, chọn `chu-trinh.csv` | "Còn tệp này cố ý có vòng tiên quyết. Hệ thống chỉ ra đúng chu trình: C, A, B, rồi quay lại C." |
| 0:57 | Chọn lại BCSE, bấm nút **Bỏ đánh dấu cả**. **Thẻ Lập lộ trình:** nhập 6 môn, 18 tín chỉ, chọn *Ngắn nhất, Branch & Bound*, bấm **Tối ưu lộ trình** | "Giờ lập lộ trình cho một sinh viên mới vào ngành máy tính. Mỗi kỳ tối đa 6 môn, 18 tín chỉ. Chọn cách tính ngắn nhất, rồi bấm Tối ưu lộ trình." |
| 1:09 | Phóng to dòng “Tốt nghiệp sau 9 kỳ” | "Kết quả là 9 kỳ, dài hơn kế hoạch chuẩn 1 kỳ." |
| 1:13 | Nhập 7 môn, 22 tín chỉ, bấm **Tối ưu lộ trình** | "Nâng lên 7 môn, 22 tín chỉ thì còn 8 kỳ, và đã chứng minh không thể ngắn hơn." |
| 1:22 | Xem cả bảng học kỳ, rồi rê chuột vào `CSE3034` | "Mỗi cột là một học kỳ. Cột càng cao thì kỳ càng nặng, vạch đỏ là trần tín chỉ. Rê vào một môn để thấy môn phải học trước và môn nó mở ra." |
| 1:34 | Cuộn xuống, bấm **Tính biên Pareto**; khoanh dòng 8 kỳ, lệch 0,00 TC | "Muốn các kỳ nhẹ đều hơn? Biên Pareto tìm được lịch vẫn 8 kỳ, nhưng tín chỉ các kỳ bằng nhau." |
| 1:43 | **Đăng nhập để lưu** → **Sinh viên** (tài khoản mẫu) → **Lưu lộ trình** → **Xuất PDF** | "Đăng nhập bằng tài khoản mẫu để lưu lộ trình, hoặc xuất ra tệp PDF, có danh sách môn của từng học kỳ." |
| 1:54 | **Thẻ Gợi ý nghề nghiệp**, bấm *AI / Machine Learning* | "Muốn theo hướng trí tuệ nhân tạo và học máy? Hệ thống tìm tập môn tự chọn tốn ít tín chỉ nhất: 2 môn, 6 tín chỉ, dạy đủ 3 kỹ năng." |
| 2:05 | **Thẻ Phân tích trượt môn**, bấm `VJU2030` trên bảng → **Phân tích tác động** | "Nếu trượt Đại số tuyến tính 2 ở kỳ 4 thì sao? Bốn kỳ đầu giữ nguyên, phần sau được xếp lại, tốt nghiệp trễ 1 kỳ." |
| 2:15 | Bấm **Quét toàn bộ môn găng (F5)** | "Quét toàn bộ thì thấy 32 trên 53 môn làm trễ tốt nghiệp, nhiều nhất 1 kỳ." |
| 2:23 | Cuộn xuống phần MDP, Monte Carlo; **Thêm môn khó** `VJU2030` (30%), các môn còn lại 5%, 1.000 kịch bản, seed 2026 → **Chạy mô phỏng** | "Thực tế không ai biết trước mình trượt môn nào. Giả định môn này trượt 30%, các môn khác 5%, rồi chạy 1.000 kịch bản." |
| 2:34 | Kết quả và biểu đồ phân bố | "Trung bình cần 8,96 kỳ. Chỉ 18,1% kịch bản xong trong 8 kỳ. Lưu ý xác suất ở đây là giả định, không phải số liệu thống kê." |
| 2:46 | **Ca kiểm chứng 1, Lean 4.** Mã định lý trong `TopoAcyclic.lean` | "Vì sao tin được kết quả? Hai định lý then chốt được máy kiểm chứng bằng Lean 4. Một: có thứ tự học khi và chỉ khi không có chu trình." |
| 2:56 | Mã định lý trong `LongestPathLowerBound.lean`, rồi nhật ký GitHub Actions của commit `2e2af0d` | "Hai: số kỳ không thể ít hơn đường đi dài nhất. Nhật ký trên GitHub cho thấy cả hai biên dịch thành công." |
| 3:06 | **Ca kiểm chứng 2, đối chứng độc lập.** Lệnh `pytest` và 6 kiểm thử tính chất | "Phần mã được kiểm thử trên đồ thị sinh ngẫu nhiên, đối chiếu với thư viện NetworkX và bộ giải CP-SAT của Google. Cả 6 kiểm thử đều đạt." |
| 3:17 | Địa chỉ trang web, ứng dụng máy tính, kho mã | "Mở trang web là dùng được ngay. Có cả ứng dụng cho macOS, Windows và Linux, chạy được khi không có mạng. Mã nguồn, chứng minh và số liệu đều có trong kho. Xin cảm ơn." |

Các tệp thử nằm trong `submission/demo/`. Cảnh lập lộ trình phải bỏ đánh dấu các môn đã đạt trước, vì bảng điểm vừa nhập làm số kỳ còn lại ít đi.

## Lệnh cho ca kiểm chứng

```bash
# Ca 1 — Lean 4
cd lean
lake build
grep -rn "sorry" CurriPath/ CurriPath.lean || echo "Khong co sorry"
lake env lean --stdin <<'EOF'
import CurriPath
#print axioms CurriPath.hasTopoOrder_iff_acyclic
#print axioms CurriPath.longestPath_lower_bound
#print axioms CurriPath.longestPath_le_length
EOF
cd ..
```

Kết quả mong đợi (như CI):

```text
Build completed successfully.
'CurriPath.hasTopoOrder_iff_acyclic' depends on axioms: [propext, Classical.choice, Quot.sound]
'CurriPath.longestPath_lower_bound' depends on axioms: [propext]
'CurriPath.longestPath_le_length' does not depend on any axioms
```

```bash
# Ca 2 — đối chứng NetworkX và CP-SAT
.venv/bin/pytest core/tests/test_graph.py core/tests/test_scheduling.py -k property -v
```

Kết quả mong đợi: `6 passed`.

## Kiểm tra trước khi nộp

- [ ] Nghe lại toàn bộ, các con số trong lời đọc khớp với màn hình.
- [ ] Không lộ email hay thông báo cá nhân.
- [ ] Nếu thay giọng đọc: giữ thời lượng dưới 5 phút và sửa lại phụ đề `.srt` cho khớp.
