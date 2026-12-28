# Thời gian chạy theo cỡ dữ liệu (M3, R8)

- **Cấu hình máy:** `macOS-27.3-arm64-arm-64bit` (11 CPU, Python 3.12.16)
- **Seed:** `20261212` · trung vị (IQR) của 11 vòng, đo xen kẽ các cỡ, tắt bộ gom rác khi đo · m = 5n
- Số mũ là độ dốc của log(thời gian) theo log(n) trên ba cỡ nhỏ nhất và ba cỡ lớn nhất.

## Số mũ đo được

| Thuật toán | Cận | n | Thời gian nhỏ nhất → lớn nhất (ms) | Số mũ lý thuyết | Ba cỡ đầu | Ba cỡ cuối |
|---|---|---|---|---|---:|---:|
| Kahn | O(n+m) | 1000–32000 | 0,767 → 32,68 | 1 | 1,03 | 1,10 |
| DFS | O(n+m) | 1000–32000 | 0,820 → 33,65 | 1 | 1,05 | 1,11 |
| Rút gọn bitset | O((n+m)n/ω + m log n) | 1250–40000 | 2,73 → 339 | 1 → 2 | 1,23 | 1,54 |
| Hu (k = 5) | O((n²/k+n) log n + m) | 500–16000 | 2,55 → 1875 | 2 (và log n) | 1,75 | 2,04 |
| Warshall bitset | O(n³/ω) | 125–4000 | 0,705 → 1581 | 2 → 3 | 2,11 | 2,35 |
| Warshall ma trận | O(n³) | 25–400 | 0,168 → 578 | 3 | 2,82 | 3,06 |

## Mô hình hai số hạng t = a·n^p + b·n^q

| Thuật toán | p | q | Hai số hạng bằng nhau tại n | Sai số tương đối lớn nhất |
|---|---:|---:|---:|---:|
| Rút gọn bitset | 1 | 2 | 11586 | 6,7% |
| Warshall bitset | 2 | 3 | 3345 | 4,0% |

## Từng cỡ

| Thuật toán | n | Trung vị (ms) | IQR (ms) |
|---|---:|---:|---:|
| Kahn | 1000 | 0,767 | 0,057 |
| Kahn | 2000 | 1,54 | 0,109 |
| Kahn | 4000 | 3,22 | 0,070 |
| Kahn | 8000 | 7,09 | 0,214 |
| Kahn | 16000 | 14,84 | 0,302 |
| Kahn | 32000 | 32,68 | 0,611 |
| DFS | 1000 | 0,820 | 0,059 |
| DFS | 2000 | 1,66 | 0,043 |
| DFS | 4000 | 3,52 | 0,204 |
| DFS | 8000 | 7,27 | 0,268 |
| DFS | 16000 | 15,16 | 0,403 |
| DFS | 32000 | 33,65 | 0,257 |
| Rút gọn bitset | 1250 | 2,73 | 0,169 |
| Rút gọn bitset | 2500 | 6,00 | 0,194 |
| Rút gọn bitset | 5000 | 14,99 | 0,358 |
| Rút gọn bitset | 10000 | 40,13 | 0,832 |
| Rút gọn bitset | 20000 | 117 | 3,70 |
| Rút gọn bitset | 40000 | 339 | 4,46 |
| Hu (k = 5) | 500 | 2,55 | 0,129 |
| Hu (k = 5) | 1000 | 8,03 | 0,201 |
| Hu (k = 5) | 2000 | 28,62 | 0,359 |
| Hu (k = 5) | 4000 | 110 | 0,477 |
| Hu (k = 5) | 8000 | 456 | 2,39 |
| Hu (k = 5) | 16000 | 1875 | 5,38 |
| Warshall bitset | 125 | 0,705 | 0,035 |
| Warshall bitset | 250 | 3,08 | 0,075 |
| Warshall bitset | 500 | 13,18 | 0,294 |
| Warshall bitset | 1000 | 61,19 | 1,25 |
| Warshall bitset | 2000 | 283 | 4,50 |
| Warshall bitset | 4000 | 1581 | 3,58 |
| Warshall ma trận | 25 | 0,168 | 0,015 |
| Warshall ma trận | 50 | 1,01 | 0,032 |
| Warshall ma trận | 100 | 8,36 | 0,484 |
| Warshall ma trận | 200 | 58,13 | 1,26 |
| Warshall ma trận | 400 | 578 | 3,33 |
