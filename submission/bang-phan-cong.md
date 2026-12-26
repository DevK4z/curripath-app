# Bảng phân công công việc — Đề tài 05 CurriPath

**Lớp:** CSE3003 1 (BCSE2025) · **Nhóm:** 5 · **Giảng viên:** Phạm Văn Khánh

> Đây là **mẫu đề xuất**. Nhóm phải sửa cho đúng việc từng người đã làm thật, khớp với lịch sử commit, trước khi ký.
> Theo đề, điểm cá nhân = điểm nhóm × α (0,5 đến 1,1), dựa trên vấn đáp, bảng này và commit.

| # | Họ tên — MSSV | Tài khoản GitHub | Mảng toán | Mảng mã nguồn / kiểm thử | Phần báo cáo, trình bày | Tỉ lệ đóng góp | Chữ ký xác nhận |
|---|---|---|---|---|---|---:|---|
| 1 | Trần Hoàng Khánh — 25112059 | `DevK4z` | T2–T5, M7, hướng mở rộng 2 (biên Pareto) | `scheduling.py`, `pareto.py`, `io.py`, `models.py`, `transcript.py`, `api/`, `data/`, `desktop/`, CI, Docker; `frontend/` (`SemesterBoard.tsx`, `ParetoPanel.tsx`, `tests/workspace.test.tsx`); `test_scheduling.py`, `test_pareto.py` | Mục 4.3–4.7, 4.10, 4.13, Ch. 5; slide 7–9, 13–15 | 40% | |
| 2 | Đào Thanh Quốc Anh — 25112008 | `AlexVN-dev` | M1, M2, T1, T7, Lean 4 (M6: T1 và cận dưới T2) | `graph.py`, `lean/` (`TopoAcyclic.lean`, `LongestPathLowerBound.lean`), `mutmut`; `test_graph.py`, kiểm thử ca biên của `electives.py`, `ilp.py` | Ch. 1–3, mục 4.1–4.2, 4.11; slide 1–6 | 20% | |
| 3 | Nguyễn Tuấn Minh — 25112082 | `minttk` | T6, M4, hướng mở rộng 1 (MDP, Monte Carlo) | `electives.py`, `ilp.py`, `mdp.py` (Bellman lặp, hành động đầu tiên, P90), API `/uncertainty`, `UncertaintyPanel.tsx`; `test_mdp.py` | Mục 4.8, 4.12; slide 10, 12 | 20% | |
| 4 | Nguyễn Quý Hiển — 25112042 | `NguyenHienn2705` | F5, M3, M5 | `impact.py` (`rank_failure_risks`), API `/impact/rank`, `ImpactTab.tsx`, `benchmarks/`; `test_electives_impact.py` | Mục 4.9, Ch. 6–8, video; slide 11, 16–18 | 20% | |
| | | | | | **Tổng** | **100%** | |

Cột tài khoản lấy từ kho; họ tên ghép theo phần slide mỗi người trình bày, nhóm kiểm tra lại. Cột mảng toán là đề xuất để mỗi người chuẩn bị vấn đáp, rộng hơn phần commit của từng tài khoản ở bảng dưới.

## Đối chiếu với lịch sử commit

Số liệu trên `main` tại commit `2e2af0d` (24/12/2026), kể cả commit merge. Chạy `git shortlog -sn` để cập nhật trước khi nộp.

| # | Tài khoản | Số commit | Pull request đã nhập | Phần thấy được trong commit | PR đã **duyệt** cho bạn khác |
|---|---|---:|---|---|---|
| 1 | `DevK4z` (tên `Kaz`, `Kaz Tran`) | 62 | 1, 2, 4, 5, 6, 7, 10, 13, 14, 15, 16 | Bản đầu của lõi, API, dữ liệu, chứng minh; MDP bản đầu; biên Pareto; định mức theo tín chỉ; giao diện mới; ứng dụng máy tính; tài liệu | 0 |
| 2 | `AlexVN-dev` | 5 | 3 | Lean 4 cho cận dưới T2 (`96c6f7f`); kiểm thử ca biên, mở rộng `mutmut` (`0daa22b`, `1d1a252`) | 0 |
| 3 | `minttk` | 4 | 9 | Nâng cấp MDP: giải Bellman lặp, phân vị, hành động đầu tiên, điều khiển số lần chạy và seed (`239983a`, `95371c7`, `a9b9648`, `3c2bf86`) | 0 |
| 4 | `NguyenHienn2705` (tên `Nguyen Hien`) | 6 | 11, 12 | Xếp hạng và quét môn găng F5, đối chiếu N1 (`66aefe0`, `3e6d5c6`, `5e8c4ed`, `8e65e4d`, `4af193c`, `57c14ab`) | 0 |

Lưu ý: tính đến 24/12/2026, 15 pull request đã nhập đều chưa có lượt duyệt của thành viên khác, trong khi R9 yêu cầu ít nhất một người duyệt.

## Xác nhận

Chúng tôi xác nhận bảng trên phản ánh đúng đóng góp của mỗi người, đã khai báo việc dùng công cụ AI (Phụ lục C của báo cáo) và mỗi người giải thích được phần mình nhận.

Ngày ___ tháng ___ năm 2026

| Thành viên 1 | Thành viên 2 | Thành viên 3 | Thành viên 4 |
|:---:|:---:|:---:|:---:|
| <br><br><br> | | | |
