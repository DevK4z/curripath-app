# N2: Lập lịch trên đồ thị sinh ngẫu nhiên và phủ kỹ năng

Hạt giống cố định `20261212`. Mỗi đồ thị có 8–30 môn, k chọn trong {2, 3, 4}. Tỉ lệ là số kỳ tìm được / số kỳ tối ưu.

## Nhánh cận so với giá trị tối ưu

| Họ đồ thị | Số đồ thị | Đúng tối ưu | Tự chứng minh tối ưu | Nhánh cận, trung vị (IQR) | CP-SAT, trung vị (IQR) |
|---|---:|---:|---:|---:|---:|
| Ngẫu nhiên, p = 0,10–0,35 | 1000 | 1000 | 1000 | 0,742 ms (0,558) | 2,759 ms (1,371) |
| Thưa, khoảng 1 cạnh mỗi môn | 400 | 400 | 400 | 0,688 ms (0,397) | 2,531 ms (0,954) |
| Phân tầng | 400 | 400 | 400 | 0,69 ms (0,405) | 2,753 ms (1,189) |
| Lịch kín cho trước | 1500 | 1500 | 1500 | 0,608 ms (0,332) | – |

Ba họ đầu lấy giá trị tối ưu từ OR-Tools CP-SAT. Họ "lịch kín cho trước" được sinh từ một lịch có mọi kỳ đủ k môn, nên số kỳ tối ưu là n/k mà không cần bộ giải.

## Từng heuristic so với tối ưu và cận Graham

| Họ đồ thị | k | Heuristic | Tối ưu | Tỉ lệ trung bình | Tỉ lệ lớn nhất | Lệch nhiều nhất | Cận 2 − 1/k | Vượt cận |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| Ngẫu nhiên, p = 0,10–0,35 | 2 | Danh sách (đường dài nhất) | 318/319 (99,69%) | 1,0003 | 1,1 | 1 kỳ | 1,5 | 0 |
| Ngẫu nhiên, p = 0,10–0,35 | 2 | Coffman–Graham | 319/319 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,5 | 0 |
| Ngẫu nhiên, p = 0,10–0,35 | 3 | Danh sách (đường dài nhất) | 327/327 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,6667 | 0 |
| Ngẫu nhiên, p = 0,10–0,35 | 3 | Coffman–Graham | 327/327 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,6667 | 0 |
| Ngẫu nhiên, p = 0,10–0,35 | 4 | Danh sách (đường dài nhất) | 354/354 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,75 | 0 |
| Ngẫu nhiên, p = 0,10–0,35 | 4 | Coffman–Graham | 354/354 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,75 | 0 |
| Thưa, khoảng 1 cạnh mỗi môn | 2 | Danh sách (đường dài nhất) | 148/148 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,5 | 0 |
| Thưa, khoảng 1 cạnh mỗi môn | 2 | Coffman–Graham | 148/148 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,5 | 0 |
| Thưa, khoảng 1 cạnh mỗi môn | 3 | Danh sách (đường dài nhất) | 123/123 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,6667 | 0 |
| Thưa, khoảng 1 cạnh mỗi môn | 3 | Coffman–Graham | 123/123 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,6667 | 0 |
| Thưa, khoảng 1 cạnh mỗi môn | 4 | Danh sách (đường dài nhất) | 129/129 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,75 | 0 |
| Thưa, khoảng 1 cạnh mỗi môn | 4 | Coffman–Graham | 129/129 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,75 | 0 |
| Phân tầng | 2 | Danh sách (đường dài nhất) | 142/142 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,5 | 0 |
| Phân tầng | 2 | Coffman–Graham | 142/142 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,5 | 0 |
| Phân tầng | 3 | Danh sách (đường dài nhất) | 128/128 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,6667 | 0 |
| Phân tầng | 3 | Coffman–Graham | 128/128 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,6667 | 0 |
| Phân tầng | 4 | Danh sách (đường dài nhất) | 130/130 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,75 | 0 |
| Phân tầng | 4 | Coffman–Graham | 130/130 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,75 | 0 |
| Lịch kín cho trước | 2 | Danh sách (đường dài nhất) | 500/500 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,5 | 0 |
| Lịch kín cho trước | 2 | Coffman–Graham | 500/500 (100,0%) | 1,0 | 1,0 | 0 kỳ | 1,5 | 0 |
| Lịch kín cho trước | 3 | Danh sách (đường dài nhất) | 496/500 (99,2%) | 1,0016 | 1,25 | 1 kỳ | 1,6667 | 0 |
| Lịch kín cho trước | 3 | Coffman–Graham | 497/500 (99,4%) | 1,0012 | 1,25 | 1 kỳ | 1,6667 | 0 |
| Lịch kín cho trước | 4 | Danh sách (đường dài nhất) | 497/500 (99,4%) | 1,0011 | 1,25 | 1 kỳ | 1,75 | 0 |
| Lịch kín cho trước | 4 | Coffman–Graham | 496/500 (99,2%) | 1,0015 | 1,25 | 1 kỳ | 1,75 | 0 |

## Tìm trường hợp xấu

Từ một đồ thị có lịch kín, đổi dần các cạnh và giữ thay đổi làm heuristic không tốt lên. Đây là trường hợp xấu nhất tìm được, không phải trường hợp xấu nhất có thể có.

| k | Heuristic | Đồ thị đã thử | Tìm được / tối ưu | Tỉ lệ | Cận 2 − 1/k |
|---:|---|---:|---:|---:|---:|
| 2 | Danh sách (đường dài nhất) | 4812 | 6 / 5 | 1,2 | 1,5 |
| 2 | Coffman–Graham | 4812 | – / – | 1,0 | 1,5 |
| 3 | Danh sách (đường dài nhất) | 4812 | 8 / 6 | 1,3333 | 1,6667 |
| 3 | Coffman–Graham | 4812 | 5 / 4 | 1,25 | 1,6667 |
| 4 | Danh sách (đường dài nhất) | 4812 | 5 / 4 | 1,25 | 1,75 |
| 4 | Coffman–Graham | 4812 | 6 / 5 | 1,2 | 1,75 |

## Thuật toán Hu trên 200 rừng (in-tree và out-tree)

Đúng tối ưu 200/200, trung vị 0,1172 ms.

## Phủ kỹ năng có trọng số, 200 bộ

| Cách giải | Đúng tối ưu | Trung vị (IQR) |
|---|---:|---:|
| Tham lam Chvátal | 107/200 (53,5%) | 0,0368 ms (0,0142) |
| Nhánh cận | 200/200 | 0,113 ms (0,0835) |
| Quy hoạch nguyên (đơn hình + nhánh cận) | 200/200 | 0,9304 ms (1,8144) |

Tham lam / tối ưu: trung vị 1,0, lớn nhất 1,5; vượt cận H(d): 0 lần. Ở 78 bộ, nới lỏng tuyến tính thấp hơn nghiệm nguyên, nên cần rẽ nhánh hoặc làm tròn lên.
