# Biên Pareto: số kỳ và độ lệch chuẩn tín chỉ mỗi kỳ

Mỗi ô là (số kỳ; σ). "Lịch ngắn nhất" là kết quả của nhánh cận trước khi san đều. Mọi điểm của một dòng dùng cùng tập môn.

## Bốn chương trình

| CTĐT | Môn / TC | Lịch ngắn nhất | Biên Pareto | Bị trội | Thời gian (s) |
|---|---|---|---|---|---:|
| VJU — BCSE | 6 / 18 | (9; 1,969) | (9; 0,567*) (10; 0,400) (11; 0,386) | – | 0,43 |
| VJU — BCSE | 7 / 22 | (8; 3,317) | (8; 0,000) | (9; 0,314) (10; 0,400) | 0,05 |
| VJU — BCSE | 8 / 24 | (7; 2,603) | (7; 0,452) (8; 0,000) | (9; 0,314) | 0,07 |
| VJU — MJM | 6 / 18 | (11; 2,712) | (11; 0,287) | (12; 0,373) (13; 0,421) | 0,19 |
| VJU — MJM | 7 / 22 | (10; 2,939) | (10; 0,490) (11; 0,287) | (12; 0,373) | 0,22 |
| VJU — MJM | 8 / 24 | (8; 3,192) | (8; 1,299*) (9; 0,497) (10; 0,490) | – | 0,49 |
| UET — CS | 6 / 18 | (8; 2,291) | (8; 0,000) | (9; 0,314) (10; 0,490) | 0,02 |
| UET — CS | 7 / 22 | (7; 3,110) | (7; 0,495) (8; 0,000) | (9; 0,314) | 0,03 |
| UET — CS | 8 / 24 | (6; 1,700) | (6; 0,471) (8; 0,000) | (7; 0,495) | 0,06 |
| HUST — IT1 | 6 / 18 | (9; 2,923) | (9; 0,314) | (10; 1,114*) (11; 0,481) | 0,66 |
| HUST — IT1 | 7 / 22 | (8; 2,872) | (8; 1,323*) (9; 0,314) | (10; 1,114*) | 1,29 |
| HUST — IT1 | 8 / 24 | (7; 5,315) | (7; 0,495) (9; 0,314) | (8; 1,323*) | 0,60 |

Không có dấu: σ chạm cận dưới nên là nhỏ nhất. `*`: không chạm cận nhưng CP-SAT chứng minh là nhỏ nhất. `†`: chưa chứng minh được hoặc CP-SAT tìm được lịch đều hơn (xem `pareto.json`).

## Bài ngẫu nhiên

| Số bài | σ nhỏ nhất (so với CP-SAT) | Chạm cận dưới | σ vượt nhiều nhất |
|---:|---:|---:|---:|
| 200 | 196 | 63 | 0,541 |

8–14 môn, 1–5 tín chỉ, có tiên quyết và kỳ lẻ/chẵn, seed 20261212; mỗi bài lấy lịch dài nhất tìm được (số kỳ tối thiểu, hoặc thêm một kỳ).
