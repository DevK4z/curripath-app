# N1: Đánh giá trên 4 chương trình đào tạo đại học thực tế

Nguồn và cách mô hình hóa từng chương trình: `data/SOURCES.md`. "Kỳ chuẩn" là thời gian đào tạo của chương trình.

## Đồ thị

| CTĐT | Tín chỉ | Môn trong CSV | Cạnh (tài liệu + suy ra) | Cạnh Hasse | Số tầng | Trượt một môn thì trễ (F5) |
|---|---:|---:|---:|---:|---:|---|
| VJU — BCSE | 152 | 107 | 23 + 16 | 39 | 4 | 33/54 môn, nhiều nhất 1 kỳ |
| VJU — MJM | 166 | 97 | 49 + 18 | 66 | 5 | 4/64 môn, nhiều nhất 1 kỳ |
| UET — CS | 136 | 69 | 57 + 7 | 64 | 4 | 5/42 môn, nhiều nhất 1 kỳ |
| HUST — IT1 | 136 | 63 | 61 + 0 | 53 | 5 | 14/50 môn, nhiều nhất 2 kỳ |

F5: lấy lịch ngắn nhất với 7 môn / 22 TC, cho trượt lần lượt từng môn rồi xếp lại các kỳ sau.

## Số kỳ tối thiểu, dữ liệu đầy đủ

| CTĐT | Kỳ chuẩn | Không giới hạn | 6 môn / 18 TC | 7 môn / 22 TC | 8 môn / 24 TC |
|---|---:|---:|---:|---:|---:|
| VJU — BCSE | 8 | 4 | 10 (tối ưu; list 10) | 8 (tối ưu; list 8) | 7 (tối ưu; list 7) |
| VJU — MJM | 9 | 5 | 11 (tối ưu; list 12) | 10 (tối ưu; list 10) | 8 (tối ưu; list 9) |
| UET — CS | 8 | 4 | 8 (tối ưu; list 8) | 7 (tối ưu; list 7) | 6 (tối ưu; list 6) |
| HUST — IT1 | 8 | 5 | 9 (tối ưu; list 9) | 8 (tối ưu; list 8) | 7 (tối ưu; list 7) |

## Số kỳ tối thiểu, chỉ dùng điều kiện ghi trong tài liệu (bỏ điều kiện suy ra và kỳ lẻ/chẵn)

| CTĐT | Kỳ chuẩn | Không giới hạn | 6 môn / 18 TC | 7 môn / 22 TC | 8 môn / 24 TC |
|---|---:|---:|---:|---:|---:|
| VJU — BCSE | 8 | – | 10 (tối ưu; list 10) | 8 (tối ưu; list 9) | 7 (tối ưu; list 8) |
| VJU — MJM | 9 | – | 11 (tối ưu; list 12) | 10 (tối ưu; list 10) | 8 (tối ưu; list 9) |
| UET — CS | 8 | – | 8 (tối ưu; list 8) | 7 (tối ưu; list 7) | 6 (tối ưu; list 6) |
| HUST — IT1 | 8 | – | 9 (tối ưu; list 9) | 8 (tối ưu; list 8) | 7 (tối ưu; list 7) |
