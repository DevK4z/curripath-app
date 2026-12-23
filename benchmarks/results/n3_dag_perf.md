# N3 & R8: Hiệu năng Bao đóng bắc cầu + Rút gọn Hasse trên DAG 5.000 đỉnh / 25.000 cạnh

- **Cấu hình máy:** `macOS-27.3-arm64-arm-64bit` (`arm64`, 11 CPU, Python 3.12.16)
- **Seed cố định:** `20261212` · Số cạnh Hasse tối giản (khớp 100% NetworkX): **19,312** / 25,000

| Cài đặt | Median (s) | IQR (s) | Tăng tốc so với Bitset |
|---|---:|---:|---:|
| **CurriPath Reverse-Topo Bitset (`dag_reduction_bitset`)** | **0.0150 s** | 0.0038 s | **1.00× (mục tiêu < 60s: ĐẠT)** |
| Baseline Python `set` (trước tối ưu R8) | 0.5425 s | 0.3351 s | **36.1× chậm hơn** |
| NetworkX (`transitive_closure_dag` + `transitive_reduction`) | 6.6409 s | 0.2907 s | **441.6× chậm hơn (mục tiêu ≥ 10×: ĐẠT)** |
