# Kịch bản video demo — tối đa 4 phút 30 giây (đề cho phép ≤ 5 phút)

## Chuẩn bị trước khi quay

1. Mở <https://devk4z.github.io/curripath-app/> trong cửa sổ trình duyệt mới, 1920×1080, giao diện sáng. **Mở trước và chạy thử một lần** để Pyodide tải xong (khoảng 10 MB).
2. Cài môi trường Python tại thư mục gốc của kho:
   ```bash
   python3 -m venv .venv && .venv/bin/pip install -e "./core[dev]" -e "./api[dev]"
   ```
3. Cài Lean để quay cảnh kiểm chứng (tải `elan` theo hướng dẫn tại <https://lean-lang.org>), rồi chạy `cd lean && lake build` một lần trước. Nếu không cài được, quay trang **GitHub Actions** của kho, mở job *CurriPath Lean 4 Formal Proof (M6)*.
4. Phóng to chữ cửa sổ dòng lệnh (≥ 16 pt). Để sẵn tệp `submission/demo/chu-trinh.csv`.

## Phân cảnh

| Mốc | Màn hình và thao tác | Lời thuyết minh |
|---|---|---|
| 0:00–0:15 | Trang chủ CurriPath | "CurriPath, đề tài 05: lập lộ trình học theo quan hệ tiên quyết. Trang này chạy nguyên mã Python của nhóm ngay trong trình duyệt, không cần máy chủ." |
| 0:15–0:45 | **Thẻ CTĐT & Hasse.** Chọn VJU BCSE; phóng to sơ đồ; bấm một môn để thấy tiên quyết | "Chương trình BCSE, 107 học phần trong tệp. Sơ đồ Hasse còn 39 cạnh, 4 tầng. Theo định lý T7, sơ đồ này là duy nhất." |
| 0:45–1:00 | Bấm **Tải CTĐT riêng** → **Kiểm tra & xem thử**, chọn `chu-trinh.csv` | "Tệp này cố ý có vòng tiên quyết. Hệ thống phát hiện đúng chu trình C → A → B → C và tô đỏ các môn trong vòng." |
| 1:00–1:45 | Chọn lại BCSE. **Thẻ Lập lộ trình.** Chế độ *Tối ưu nhất — Branch & Bound*, 7 môn, 22 TC; bấm **Tối ưu lộ trình**; cuộn các kỳ; bấm **Xuất PDF** và mở tệp | "Kết quả 8 kỳ, bằng thời gian chuẩn, trạng thái Tối ưu: cận trên bằng cận dưới. Đổi trần còn 6 môn, 18 tín chỉ thì cần 10 kỳ." (đổi và chạy lại để thấy) |
| 1:45–2:15 | **Thẻ Gợi ý nghề nghiệp.** Bấm *AI / Machine Learning* → **Tìm tập môn tối ưu**; mở phần so sánh thuật toán | "Bài toán phủ tập có trọng số. Hai môn, 6 tín chỉ, phủ đủ ba kỹ năng; hệ thống cũng báo môn tiên quyết cần học trước." |
| 2:15–2:55 | Đặt lại 7 môn / 22 TC, chạy lại. **Thẻ Phân tích trượt môn.** Bấm `VJU2030` → **Phân tích tác động** | "Giả sử trượt Đại số tuyến tính 2 ở kỳ 4. Bốn kỳ đã qua giữ nguyên, phần còn lại được xếp lại: tốt nghiệp chậm 1 kỳ, từ 8 thành 9." |
| 2:55–3:40 | **Ca kiểm chứng 1 — chứng minh máy kiểm.** Dòng lệnh (lệnh ở dưới) | "Định lý: đồ thị có thứ tự tô pô khi và chỉ khi không có chu trình, chứng minh bằng Lean 4. Build thành công, không có sorry, chỉ dùng ba tiên đề chuẩn." |
| 3:40–4:15 | **Ca kiểm chứng 2 — đối chứng độc lập.** Chạy `pytest` (lệnh ở dưới) | "Kiểm thử theo tính chất sinh đồ thị ngẫu nhiên: sơ đồ Hasse phải trùng NetworkX, nhánh cận và thuật toán Hu phải trùng bộ giải CP-SAT của Google." |
| 4:15–4:30 | Quay lại trang web; hiện địa chỉ kho mã | "Mã nguồn, chứng minh và số liệu thực nghiệm đều có trong kho. Xin cảm ơn." |

## Lệnh cho ca kiểm chứng

```bash
# Ca 1 — Lean 4
cd lean
lake build
grep -rn "sorry" CurriPath/ CurriPath.lean || echo "Khong co sorry"
printf 'import CurriPath.TopoAcyclic\n#print axioms CurriPath.hasTopoOrder_iff_acyclic\n' | lake env lean --stdin
cd ..
```

Kết quả mong đợi (như CI):

```text
Build completed successfully.
'CurriPath.hasTopoOrder_iff_acyclic' depends on axioms: [propext, Classical.choice, Quot.sound]
```

```bash
# Ca 2 — đối chứng NetworkX và CP-SAT
.venv/bin/pytest core/tests/test_graph.py core/tests/test_scheduling.py -k property -v
```

Kết quả mong đợi: `4 passed`.

## Sau khi quay

- [ ] Thời lượng ≤ 4:30, nghe rõ tiếng, chữ đọc được ở 1080p.
- [ ] Không lộ email, thông báo cá nhân hay thẻ trình duyệt riêng.
- [ ] Các con số trong lời đọc khớp với màn hình.
