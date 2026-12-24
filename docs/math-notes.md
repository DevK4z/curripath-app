# Đặc tả Toán học & Kiểm chứng Hình thức — CurriPath (Đề tài 05)

Tài liệu này trình bày đầy đủ các hạng mục **M1–M7** cho bài toán **Lập lộ trình học tập theo quan hệ tiên quyết (CurriPath)** thuộc học phần *Toán rời rạc*, Trường Đại học Việt Nhật – ĐHQGHN.

Chứng minh đầy đủ của các định lý T1–T7 nằm ở [`chung-minh.md`](chung-minh.md). Nguồn dữ liệu nằm ở [`../data/SOURCES.md`](../data/SOURCES.md).

---

## M1. Đặc tả Hình thức Mô hình Toán học

Một chương trình đào tạo được biểu diễn bởi bộ $ \mathcal{C} = (C, R, Q, \text{tc}, \text{par}, \mathcal{G}, K) $:

- $C$: tập hữu hạn học phần ($|C| = n$), mỗi học phần $c \in C$ có số tín chỉ $\text{tc}(c) \in \mathbb{Z}_{>0}$, quy luật kỳ mở $\text{par}(c) \in \{\text{any}, \text{odd}, \text{even}\}$, và tập kỹ năng đầu ra $K(c) \subseteq \mathcal{K}$.
- $R \subseteq C \times C$: quan hệ **tiên quyết chặt** — $(u, v) \in R$ yêu cầu $s(u) < s(v)$ với $s : C' \to \mathbb{Z}_{\ge 1}$ là học kỳ xếp lịch.
- $Q \subseteq C \times C$: quan hệ **học song hành** (corequisite) — $(u, v) \in Q$ yêu cầu $s(u) \le s(v)$.
- $\mathcal{G} = \{(G_j, m_j)\}_{j=1}^q$: các nhóm học phần tự chọn $G_j \subseteq C$ với định mức bắt buộc $m_j \in \{0, \dots, |G_j|\}$ môn. Một nhóm có thể khai báo định mức $R_j$ **tín chỉ** thay cho $m_j$ môn (`ElectiveGroup.required_credits`), không khai báo cả hai.
- $P \subseteq C$: tập học phần sinh viên **đã hoàn thành** (bảng điểm hiện tại).

### Tính khả thi đồ thị (T1 & Chu trình hỗn hợp)
Hệ ràng buộc thứ tự $R \cup Q$ trên tập môn chưa học $C \setminus P$ có nghiệm $s$ thỏa $s(u) < s(v)$ ($\forall (u,v) \in R$) và $s(u) \le s(v)$ ($\forall (u,v) \in Q$) **khi và chỉ khi** không tồn tại chu trình có hướng nào trong $R \cup Q$ chứa ít nhất một cạnh chặt thuộc $R$ (tương đương: không thành phần liên thông mạnh nào của $(C, R \cup Q)$ chứa cạnh của $R$). Hệ thống kiểm tra điều kiện này bằng thuật toán **Tarjan SCC** ($O(|V|+|E|)$) trong `curripath_core.graph.find_mixed_cycle`.

### Rút gọn bắc cầu & Biểu đồ Hasse (T1, T7)
Với DAG $G = (C, R)$:
- Bao đóng bắc cầu $R^+$: tập mọi cặp $(u, v)$ sao cho có đường đi có hướng khác rỗng từ $u$ đến $v$.
- Rút gọn bắc cầu (Hasse) $R^-$: tập cạnh tối giản sao cho $(R^-)^+ = R^+$.
- **Định lý duy nhất (T7):** Trên mọi DAG hữu hạn, rút gọn bắc cầu $R^-$ là **duy nhất** và chính là tập cạnh trực tiếp không tồn tại đường đi độ dài $\ge 2$:
  $$R^- = \{(u, v) \in R \mid \neg \exists w \in C : (u, w) \in R \land (w, v) \in R^+\}.$$
- Cài đặt bitset theo thứ tự topo ngược (`dag_reduction_bitset`): với mỗi đỉnh $u$, tính `indirect[u] = OR_{w ∈ out(u)} reach[w]` và giữ lại $(u, v)$ khi và chỉ khi bit thứ $v$ trong `indirect[u]` bằng $0$. Độ phức tạp $O((|V|+|E|) \cdot |V|/w)$ (với độ rộng từ $w=64$ của số nguyên Python).

### Bài toán Tối ưu Lộ trình Học kỳ (T2–T5, F3)
Tìm tập học phần được chọn $S \subseteq C \setminus P$ và ánh xạ $s : S \to \{1, \dots, T\}$ tối thiểu hóa $T$ thỏa:
1. Mọi môn bắt buộc và môn cưỡng bức ($c \in C_{\text{mand}} \cup F_{\text{forced}}$) thuộc $S$; mỗi nhóm tự chọn $(G_j, m_j)$ có **đúng** $m_j$ môn: $|(P \cup S) \cap G_j| = m_j$. Nhóm định mức theo tín chỉ cần $\sum_{c \in (P \cup S) \cap G_j} \text{tc}(c) \ge R_j$, và chỉ xét các cách chọn không có môn thừa (Mệnh đề 4″ trong [`chung-minh.md`](chung-minh.md)). Chỉ khi các môn đã học, môn cưỡng bức hoặc môn tiên quyết bắt buộc đã vượt định mức thì nhóm mới vượt định mức một cách không cần thiết; khi đó không chọn thêm môn nào và hệ thống báo cảnh báo.
2. Đóng theo tiên quyết & song hành: $\forall c \in S$, mọi $p \in \text{prereqs}(c) \setminus P$ thuộc $S$ với $s(p) < s(c)$, và mọi $q \in \text{coreqs}(c) \setminus P$ thuộc $S$ với $s(q) \le s(c)$.
3. Giới hạn học kỳ: $\forall t \in \{1..T\}$, $|\{c \in S : s(c)=t\}| \le k$ và $\sum_{s(c)=t} \text{tc}(c) \le L$.
4. Kỳ chẵn/lẻ: $\forall c \in S$, nếu $\text{par}(c) \ne \text{any}$ thì $\text{par}(c) = \text{parity}(t)$.

Trong các lịch có cùng số kỳ nhỏ nhất, chương trình chọn lịch gần kế hoạch chuẩn của trường hơn bằng cách dời hoặc đổi chỗ từng cặp môn (`_follow_standard_plan`). Bước này là tìm kiếm cục bộ: nó không đổi số kỳ và không khẳng định là gần nhất.

### Bài toán Phủ Kỹ năng Nghề nghiệp — Weighted Set Cover (T6, F4)
Cho tập kỹ năng mục tiêu $K^*$, đặt $K_{\text{rem}} = K^* \setminus \bigcup_{c \in P} K(c)$. Tìm tập học phần tự chọn $X$ tối thiểu hóa $\sum_{c \in X} \text{tc}(c)$ sao cho $\bigcup_{c \in X} K(c) \supseteq K_{\text{cov}}$, trong đó $K_{\text{cov}} = K_{\text{rem}} \cap \bigcup_{c \in E_{\text{avail}}} K(c)$ (các kỹ năng ngoài $K_{\text{cov}}$ được báo cáo minh bạch trong `uncoverable_skills`).

Viết thành quy hoạch nguyên với biến $x_c \in \{0,1\}$: $\min \sum_c \text{tc}(c)\,x_c$ sao cho $\sum_{c:\, s \in K(c)} x_c \ge 1$ với mọi $s \in K_{\text{cov}}$. Mô-đun `ilp.py` giải nới lỏng tuyến tính bằng đơn hình đối ngẫu trên phân số chính xác (quy tắc Bland, không có sai số làm tròn), rồi rẽ nhánh trên biến phân số. Giá trị nới lỏng được trả về ở `lp_bound`.

### Bài toán Phân tích Tác động Trượt môn sau thi (F5)
Khi sinh viên trượt tập môn $F$ ở kỳ $t_0$:
- Toàn bộ các học phần đã qua trong các kỳ $1 \dots t_0$ được **giữ cố định tuyệt đối** (không kéo môn tương lai ngược về kỳ đã thi).
- Bài toán hậu tố bắt đầu từ kỳ $t_0 + 1$ với tính chẵn/lẻ $\text{parity}(t_0 + 1)$. Nếu `allow_elective_substitution=False`, mọi môn $c \in F$ đều bắt buộc học lại; môn chỉ mở kỳ lẻ bị trượt ở kỳ lẻ tự động lùi sang $\ge t_0 + 2$.
- Độ trễ tốt nghiệp: $\Delta = T_{\text{mới}} - T_{\text{gốc}}$. Nếu dùng heuristic và xuất hiện $\Delta < 0$ (nghịch lý Graham), hệ thống phát cảnh báo rõ ràng.
- **Xếp hạng môn găng** (`rank_failure_risks`): cho trượt lần lượt từng môn chưa qua của lộ trình gốc, mỗi lần một môn, được độ trễ $\Delta(c)$. Các môn được xếp theo $\Delta(c)$ giảm dần, rồi số môn khác phải dời giảm dần, kỳ học sớm hơn, mã môn. Hàm mặc định dùng heuristic; giao diện mặc định dùng nhánh cận với giới hạn thời gian cho từng môn. Với cùng lộ trình gốc, độ trễ theo heuristic không nhỏ hơn độ trễ tối ưu, nên nó có thể báo trễ thừa.

---

## M2. Bảy Bất biến Kiểm chứng bằng Property-Based Testing (Hypothesis)

Tất cả 7 bất biến cốt lõi được kiểm chứng tự động bằng **Hypothesis** trong `core/tests/`:

| # | Bất biến (Invariant) | Tập tin kiểm thử |
|---|---|---|
| 1 | Đồ thị $G$ không chu trình $\iff$ Kahn và DFS đều thành công và mọi cạnh $(u,v)$ thỏa $\text{pos}[u] < \text{pos}[v]$; có chu trình $\implies$ trích xuất được chu trình đóng hợp lệ nằm trong $E$. | `core/tests/test_graph.py` |
| 2 | `warshall_matrix == warshall_bitset == dag_closure_bitset == nx.transitive_closure` trên mọi DAG ngẫu nhiên. | `core/tests/test_graph.py` |
| 3 | Tính đúng đắn & duy nhất (T7) của rút gọn Hasse: $(R^-)^+ = R^+$, bỏ bất kỳ cạnh nào khỏi $R^-$ làm co hẹp bao đóng, và hoán vị nhãn đỉnh cho cùng tập cạnh $R^-$. | `core/tests/test_graph.py` |
| 4 | Mọi lịch do B&B / Heuristic / Hu / Coffman–Graham sinh ra đều thỏa mãn mọi ràng buộc tiên quyết, song hành, $k$, $L$, chẵn/lẻ, định mức nhóm tự chọn; đồng thời $LB \le UB$ và $\text{gap} \ge 0$. | `core/tests/test_scheduling.py` |
| 5 | B&B khớp **OR-Tools CP-SAT**, Coffman–Graham khớp OPT tại $k=2$, Hu khớp OPT trên rừng in-tree/out-tree, và List Heuristic thỏa cận Graham $H_{\text{list}} \le (2 - 1/k) \cdot \text{OPT}$. | `core/tests/test_scheduling.py` |
| 6 | Weighted Set Cover: nhánh cận, quy hoạch nguyên và CP-SAT cho cùng giá trị; $\text{OPT}_{\text{exact}} \le \text{Cost}_{\text{greedy}} \le H(d) \cdot \text{OPT}_{\text{exact}}$ và cả hai phủ đủ mọi kỹ năng phủ được. | `core/tests/test_electives_impact.py` |
| 7 | Phân tích trượt môn với B&B chính xác thỏa tính đơn điệu $\Delta \ge 0$ và giữ nguyên 100% học phần không trượt trong các kỳ $1 \dots t_0$. | `core/tests/test_electives_impact.py` |

Ngoài bảy bất biến trên còn các kiểm thử tính chất:

- **T2** (150 ví dụ): `schedule_unbounded` cho đúng số đỉnh của đường đi dài nhất tính bằng NetworkX, và mỗi môn $v$ nằm đúng kỳ $\sigma(v)$.
- **T5** (30 ví dụ): Hu khớp CP-SAT trên rừng in-tree và out-tree.
- **Định mức theo tín chỉ** (250 ví dụ): các cách chọn được sinh ra đúng bằng tập các cách chọn tối tiểu tìm bằng duyệt mọi tập con.
- **Biên Pareto** (120 và 60 ví dụ): mọi lịch hợp lệ, biên không có điểm bị trội; không lịch nào đều hơn kết quả duyệt vét cạn, và điểm được ghi là "đã chứng minh" thì đúng bằng giá trị nhỏ nhất.
- **MDP** (60, 25, 100 và 60 ví dụ): không có rủi ro thì $\mathbb E[H^*]$ bằng số kỳ của nhánh cận; trùng với lặp giá trị trên mọi trạng thái và hành động; không giảm khi tăng $p_c$; không tăng khi đã qua thêm môn.

---

## M3. Độ phức tạp & Tính NP-Hard

| Thuật toán | Lớp bài toán | Độ phức tạp thời gian | Ghi chú lý thuyết |
|---|---|---|---|
| Kahn / DFS / Tarjan SCC (`graph.py`) | Kiểm tra DAG, chu trình hỗn hợp | $O(\|V\| + \|E\|)$ | Không dùng đệ quy Python (tránh tràn stack ở $n=5000$) |
| Warshall ma trận (`warshall_matrix`) | Bao đóng bắc cầu tổng quát | $O(n^3)$ | Tham chiếu sách giáo khoa |
| Reverse-Topo Bitset (`dag_reduction_bitset`) | Bao đóng & Hasse trên DAG | $O((\|V\|+\|E\|) \cdot \|V\|/w)$ | Nhanh hơn **441.6×** so với NetworkX ở 5.000 đỉnh |
| Longest-Path DP (`schedule_unbounded`) | $P_\infty \mid \text{prec}, p_j=1 \mid C_{\max}$ | $O(\|V\| + \|E\|)$ | Tối ưu tuyệt đối khi $k = \infty, L = \infty$ |
| Hu (1961) (`schedule_hu`) | $P \mid \text{in/out-tree}, p_j=1 \mid C_{\max}$ | $O(\|V\| \log \|V\| + \|E\|)$ | Tối ưu tuyệt đối trên rừng cây |
| Coffman–Graham (1972) | $P2 \mid \text{prec}, p_j=1 \mid C_{\max}$ | $O(n^2)$ trên Hasse $R^-$ | Tối ưu tuyệt đối khi $k=2$ |
| List Heuristic (`schedule_list_heuristic`) | $P \mid \text{prec}, p_j=1 \mid C_{\max}$ | $O(n^2 + m)$ | Đảm bảo cận Graham $(2 - 1/k)$ khi $L=\infty$ |
| Branch & Bound (`schedule_branch_and_bound`) | $P \mid \text{prec}, p_j=1 \mid C_{\max}$ (NP-hard theo Ullman 1975 khi $k$ tổng quát) | Hàm mũ trường hợp xấu nhất; thực tế khoảng **0.55 ms** median ($n \le 30$) | Dùng cận Fernandez–Hu, luật trội forced-node, phá đối xứng theo tập hậu duệ, IDA* với bảng chuyển vị `failed_budget` |
| Nhánh cận tổng quát (tín chỉ, chẵn/lẻ, song hành, tự chọn) | F3 đầy đủ | Hàm mũ trường hợp xấu nhất | Cận môn nặng (Mệnh đề 4′), gộp các môn tự chọn hoán đổi được, tìm nhanh theo hai chiều với số kỳ cho trước trước khi duyệt cây |
| Quy hoạch nguyên (`ilp.py`) | Weighted Set Cover | Hàm mũ trường hợp xấu nhất | Đơn hình đối ngẫu trên phân số + nhánh cận |
| Chvátal Greedy / Exact B&B (`electives.py`) | Weighted Set Cover (NP-hard theo Karp 1972) | Greedy $O(\|C\|\|K\|)$; Exact B&B dùng cận mật độ phân số $\sum_{s \in U} \min_{c \ni s} \frac{\text{tc}(c)}{\|K(c) \cap U\|}$ | Greedy đảm bảo xấp xỉ $H(d) = \sum_{i=1}^d \frac{1}{i}$ |

---

## M4. Chuẩn Siêu dữ liệu Tối ưu (Optimization Metadata)

Mọi bộ giải tối ưu (`ScheduleResult`, `SkillCoverResult`) đều trả về đầy đủ:
- `status`: `"optimal" | "feasible" | "infeasible" | "timeout"`
- `lb`, `ub` (bài toán **tối thiểu hóa** nên $LB \le \text{OPT} \le UB$, đảo vai trò so với bài toán tối đa hóa)
- `gap`: $\dfrac{UB - LB}{\max(10^{-9}, |UB|)}$ (bằng `0.0` khi chứng minh được tối ưu)
- `runtime_ms`, `stop_reason`, `nodes_explored`

---

## M5. Ranh giới Phạm vi Thực hiện

- **Đã cài đặt:** `F1–F6`, `T1–T7`, `N1–N3`, `M1–M7`, `R1–R8` và phần CI của `R9` (`curripath_core` thuần Python không gọi bộ giải ngoài, FastAPI + SQLite + phân quyền + PDF tiếng Việt, giao diện React + Cytoscape.js, Docker Compose, GitHub Actions), và nhập bảng điểm từ CSV/Excel.
- **Mức kiểm chứng:** T1 và chiều cận dưới của T2 có chứng minh máy kiểm bằng Lean 4 không `sorry`. T2 (đầy đủ) đến T7 có chứng minh viết tay trong [`chung-minh.md`](chung-minh.md). Cài đặt được đối chiếu với CP-SAT và NetworkX bằng kiểm thử; kiểm thử không thay cho chứng minh chương trình đúng.
- **Giới hạn của mô hình dữ liệu:** nhóm tự chọn định mức theo số môn hoặc theo tín chỉ (từ v1.1); điều kiện "môn A hoặc môn B" và "chọn trọn một mô-đun" chưa biểu diễn trực tiếp được. Cách xử lý ở từng chương trình ghi trong [`SOURCES.md`](../data/SOURCES.md).
- **Hướng mở rộng 1 (sau v1.0):** lập lộ trình dưới bất định bằng MDP và Monte Carlo, xem [mục riêng](#hướng-mở-rộng-1-lập-lộ-trình-dưới-bất-định-mdp-monte-carlo).
- **Hướng mở rộng 2 (v1.1):** biên Pareto giữa số kỳ và độ đồng đều của tải tín chỉ, xem [mục riêng](#hướng-mở-rộng-2-biên-pareto-số-kỳ--độ-đều-tín-chỉ).

---

## M6. Kiểm chứng Hình thức bằng Lean 4

Hai định lý dưới đây được chứng minh hoàn toàn bằng nhân thuần **Lean 4.14.0** (không tải Mathlib, **0 `sorry`**).

### 1. Có thứ tự tô pô ⇔ không chu trình (T1)

Tệp [`lean/CurriPath/TopoAcyclic.lean`](../lean/CurriPath/TopoAcyclic.lean):

```lean
theorem hasTopoOrder_iff_acyclic {n : Nat} (G : Fin n → Fin n → Bool) :
    HasTopoOrder G ↔ Acyclic G
```

- **Chiều thuận (`hasTopoOrder_implies_acyclic`):** Quy nạp trên đường đi `Reach G u v` suy ra `pos u < pos v`, nên chu trình `Reach G u u` dẫn đến mâu thuẫn `pos u < pos u`.
- **Chiều đảo (`acyclic_implies_hasTopoOrder`):** Gán hạng `pos u = |{ w : Fin n | Reach G w u }|` (số lượng tiền bối chặt của `u`). Với mọi cạnh `G u v = true`, tập tiền bối của `u` là **tập con thực sự** của tập tiền bối của `v` (vì `u` là tiền bối của `v` nhưng không phải tiền bối của chính `u` do `Acyclic G`), suy ra `pos u < pos v`.

### 2. Cận dưới đường đi dài nhất (T2)

Tệp [`lean/CurriPath/LongestPathLowerBound.lean`](../lean/CurriPath/LongestPathLowerBound.lean):

```lean
theorem longestPath_lower_bound {n : Nat} (G : Fin n → Fin n → Bool) (s : Fin n → Nat)
    (hs : ∀ u v : Fin n, G u v = true → s u < s v)
    {L : Nat} {v : Fin n} (hp : PathTo G L v) : s v ≥ L - 1

theorem longestPath_le_length {n : Nat} (G : Fin n → Fin n → Bool) (s : Fin n → Nat) {l T : Nat}
    (hs : ValidSchedule G s) (h1 : ∀ v : Fin n, 1 ≤ s v) (hT : ∀ v : Fin n, s v ≤ T)
    (hl : IsLongestPath G l) : l ≤ T
```

- **Định nghĩa:** `PathTo G L v` nghĩa là có đường đi có hướng gồm đúng `L` đỉnh kết thúc tại `v`, định nghĩa quy nạp: một đỉnh là đường đi có `L = 1`; nối thêm một cạnh thì `L` tăng 1. `IsLongestPath G l` nghĩa là có đường đi `l` đỉnh và không đường đi nào nhiều đỉnh hơn.
- **Chứng minh:** Nếu mọi kỳ đều có số thứ tự $\ge b$ thì quy nạp trên `PathTo` cho $b+L\le s(v)+1$, vì mỗi cạnh làm $s$ tăng ít nhất 1. Lấy $b=0$ được $s(v)\ge L-1$.
- **Hệ quả:** Lấy $b=1$ được $s(v)\ge L$, nên mọi lịch hợp lệ dùng các kỳ $1,\dots,T$ đều có $T\ge\ell$.
- **Phạm vi:** Lean chỉ kiểm chiều cận dưới $T^*\ge\ell$ của Định lý 3 trong [`chung-minh.md`](chung-minh.md). Chiều đạt được ($T^*\le\ell$) vẫn là chứng minh viết tay.

### Kết quả kiểm tra máy (`lake build` và `#print axioms`)

```
Build completed successfully.
'CurriPath.hasTopoOrder_iff_acyclic' depends on axioms: [propext, Classical.choice, Quot.sound]
'CurriPath.longestPath_lower_bound' depends on axioms: [propext]
'CurriPath.longestPath_le_length' does not depend on any axioms
```

CI chạy lại các lệnh này và báo lỗi nếu còn `sorry` trong mã hoặc `sorryAx` trong danh sách tiên đề.

---

## M7. Cận dưới và Độ khó

Quy ước như [`chung-minh.md`](chung-minh.md): $C'$ là tập môn phải học, $n=|C'|$, $\ell$ là số đỉnh của đường đi dài nhất, $T^*$ là số học kỳ tối ưu.

### 1. Cận dưới $\Omega(|V|+|E|)$: Kahn, DFS, Tarjan và DP đường dài nhất tối ưu tiệm cận

**Mệnh đề.** Đồ thị $G=(V,E)$ cho bằng danh sách kề, không cho trước $|E|$. Mọi thuật toán đúng để kiểm tra chu trình, sắp xếp tô pô, hoặc tính lịch ngắn nhất khi $k=L=\infty$ phải đọc mọi danh sách kề và mọi cạnh khi đầu vào là DAG. Do đó thời gian là $\Omega(|V|+|E|)$.

*Chứng minh.* Xét một DAG $G$ và giả sử thuật toán dừng mà chưa đọc hết. Nếu còn một cạnh $(u,v)$ chưa đọc, thay cạnh đó bằng khuyên $(u,u)$. Nếu còn danh sách kề của đỉnh $u$ chưa đọc đến cuối, thêm khuyên $(u,u)$ vào phần chưa đọc. Đồ thị mới $G'$ có chu trình, nhưng thuật toán đọc đúng những dữ liệu như trước nên trả lời như trên $G$: "không có chu trình", một thứ tự tô pô, hoặc một lịch. Cả ba đều sai với $G'$, vì $G'$ không có thứ tự tô pô (Định lý 1) và không có lịch hợp lệ. Vậy phải đọc đủ $|V|$ danh sách và $|E|$ cạnh. ∎

**Hệ quả.** Các thuật toán sau chạy trong $O(|V|+|E|)$, khớp cận dưới, nên là $\Theta(|V|+|E|)$ và **tối ưu tiệm cận**:

- Kahn (`topo_sort_kahn`) và DFS (`find_cycle`, `topo_sort_dfs`);
- kiểm tra chu trình bằng Tarjan SCC (`tarjan_scc`, `find_mixed_cycle`);
- quy hoạch động đường dài nhất trong `schedule_unbounded`, tính trên tập $C'$ đã xác định. Bước chọn môn tự chọn trước đó không nằm trong khẳng định này.

### 2. Cận dưới số học kỳ

Với $\lambda(v)$ là số đỉnh của đường đi dài nhất bắt đầu từ $v$ và $N_{\ge i}=|\{v\in C':\lambda(v)\ge i\}|$, Mệnh đề 4 trong [`chung-minh.md`](chung-minh.md) chứng minh:

$$T^*\ \ge\ \max\left(\ell,\ \lceil |C'|/k\rceil\right),\qquad T^*\ \ge\ (i-1)+\lceil N_{\ge i}/k\rceil\quad\text{với mọi } 1\le i\le\ell.$$

- Cận thứ hai bao gồm cận thứ nhất: $i=1$ cho $\lceil |C'|/k\rceil$, $i=\ell$ cho ít nhất $\ell$.
- Trên rừng in-tree, giá trị lớn nhất theo $i$ của cận thứ hai **bằng đúng** $T^*$, và thuật toán Hu (1961) đạt được nó (Định lý 6). Rừng out-tree đưa về in-tree bằng cách đảo chiều cạnh, khi đó $\lambda$ tính trên đồ thị đảo.
- Trên DAG tổng quát cận có thể nhỏ hơn $T^*$, nên nhánh cận vẫn phải tìm kiếm. Khi có trần tín chỉ $L$, Mệnh đề 4′ (cận môn nặng) cho cận chặt hơn.

### 3. Tính NP-khó và giới hạn xấp xỉ

**Lập lịch.** $P\mid\text{prec},p_j=1\mid C_{\max}$ là **NP-khó** khi $k$ thuộc dữ liệu vào (Ullman 1975). Bài toán F3 chứa nó như trường hợp riêng ($L$ đủ lớn, không có chẵn/lẻ, song hành, tự chọn), nên cũng NP-khó. Với $k=2$, Coffman–Graham giải tối ưu trong thời gian đa thức.

**Phủ kỹ năng.** Weighted Set Cover là **NP-khó** (Karp 1972), kể cả khi mọi trọng số bằng nhau. Với $U$ là tập kỹ năng cần phủ và $d=\max_c|K(c)\cap U|$:

| Kết quả | Không có thuật toán đa thức đạt tỷ số | Giả thiết |
|---|---|---|
| Feige (1998) | $(1-\varepsilon)\ln\|U\|$, với mọi $\varepsilon>0$ cố định | $\mathrm{NP}\not\subseteq\mathrm{DTIME}(n^{O(\log\log n)})$ |
| Dinur–Steurer (2014) | $(1-\varepsilon)\ln\|U\|$, với mọi $\varepsilon>0$ cố định | $\mathrm P\ne\mathrm{NP}$ |
| Trevisan (2001) | $\ln d-O(\ln\ln d)$, khi mỗi tập có không quá $d$ phần tử | $\mathrm P\ne\mathrm{NP}$ |

Tham lam Chvátal đạt $H(d)\le1+\ln d$ (Định lý 7). So với kết quả của Trevisan, $H(d)$ chỉ hơn cận dưới một lượng $O(\ln\ln d)$, tức $H(d)=(1+o(1))\ln d$ khi $d\to\infty$. Vì vậy tham lam **tối ưu tiệm cận về tỷ số xấp xỉ** nếu $\mathrm P\ne\mathrm{NP}$.

**Hệ quả thiết kế.** Không thể hứa vừa tối ưu vừa chạy trong thời gian đa thức. Hệ thống dùng heuristic để có nghiệm ngay, nhánh cận và quy hoạch nguyên để chứng nhận tối ưu ở quy mô một CTĐT, và báo $LB$, $UB$, $\text{gap}$ (M4) khi hết thời gian.

**Nguồn:**
J. D. Ullman (1975), *NP-complete scheduling problems*, J. Comput. Syst. Sci. 10(3) ·
R. M. Karp (1972), *Reducibility among combinatorial problems* ·
U. Feige (1998), *A threshold of ln n for approximating set cover*, J. ACM 45(4) ·
L. Trevisan (2001), *Non-approximability results for optimization problems on bounded degree instances*, STOC ·
I. Dinur, D. Steurer (2014), *Analytical approach to parallel repetition*, STOC.

---

## Hướng mở rộng 1: Lập lộ trình dưới bất định (MDP, Monte Carlo)

Mã nguồn: [`mdp.py`](../core/src/curripath_core/mdp.py). Kiểm thử: [`test_mdp.py`](../core/tests/test_mdp.py).

**Mô hình.** Tập môn $C'$ cố định. Mỗi lần học, môn $c$ trượt với xác suất $p_c\in[0,1)$, độc lập với mọi môn và mọi lần học khác, và phải học lại đến khi qua. Trạng thái là tập môn đã qua $S\subseteq C'$; hành động $A$ là một tập môn đủ điều kiện, trong giới hạn $k$ môn và $L$ tín chỉ. Mỗi kỳ tốn chi phí 1. $V(S)$ là kỳ vọng nhỏ nhất của số kỳ còn lại, $V(C')=0$ và $\mathbb E[H^*]=V(\emptyset)$.

**Phương trình Bellman.** Đặt $q_A=\prod_{c\in A}p_c$ là xác suất trượt hết. Với một hành động $A\ne\emptyset$ cố định:

$$V=1+\sum_{\emptyset\ne P\subseteq A}\Pr(P\mid A)\,V(S\cup P)+q_A V
\quad\Longrightarrow\quad
V(S)=\min_A\frac{1+\sum_{\emptyset\ne P\subseteq A}\Pr(P\mid A)\,V(S\cup P)}{1-q_A}.$$

Số 1 nằm **trong** tử số, vì kỳ trượt hết cũng tốn một kỳ. Với một môn, công thức cho $1/(1-p)$, đúng kỳ vọng của phân phối hình học. Vế phải chỉ dùng các tập lớn hơn $S$, nên tính ngược theo kích thước $S$ là đủ.

**Cài đặt.** `solve_mdp_exact` không đệ quy: nó dò các trạng thái đến được từ $\emptyset$ bằng ngăn xếp, lưu sẵn các phép chuyển, rồi tính $V$ theo $|S|$ giảm dần. Kết quả gồm $\mathbb E[H^*]$, chính sách tối ưu và **hành động đầu tiên** (`first_action`): tập môn nên đăng ký ở kỳ tới.

**Kỳ lẻ/chẵn.** Khi có môn chỉ mở một loại kỳ, trạng thái là $(S,\text{loại kỳ})$. Trượt hết ở kỳ lẻ dẫn tới cùng $S$ ở kỳ chẵn và ngược lại, nên mỗi $S$ có hai phương trình phụ thuộc nhau; chúng được giải bằng lặp chính sách.

**Mệnh đề.** (a) $S\subseteq S'\Rightarrow V(S')\le V(S)$. (b) Chỉ cần xét các hành động cực đại. (c) $\mathbb E[H^*]$ không giảm khi tăng bất kỳ $p_c$ nào.

*Chứng minh.* (a) Từ $S'$, làm theo chính sách tối ưu của $S$ và bỏ qua các môn đã qua (coi như kết quả của chúng được rút ngẫu nhiên). Hành động vẫn hợp lệ vì điều kiện đã qua ở $S$ cũng đã qua ở $S'$, và không chậm hơn. (b) Cho $A\subseteq B$ cùng hợp lệ và dùng chung kết quả thi cho các môn trong $A$: $B$ luôn dẫn tới tập chứa tập mà $A$ dẫn tới, nên theo (a) $B$ không kém hơn. (c) Với $p\le p'$, sinh viên ở mô hình $p$ có thể coi mỗi lần qua môn là "trượt" với xác suất $(p'_c-p_c)/(1-p_c)$. Khi đó kết quả có phân phối đúng như mô hình $p'$, nên chính sách tối ưu của $p'$ đạt cùng kỳ vọng ở mô hình $p$; học lại môn đã qua không bao giờ cần thiết. ∎

**Quy mô.** Có tới $2^{|C'|}$ trạng thái, nên `solve_mdp_exact` chỉ nhận $|C'|\le12$. Với CTĐT đầy đủ, `simulate_mdp_monte_carlo` chạy $N$ kịch bản (mặc định 1.000, seed cố định) và xếp lại phần còn lại sau mỗi kỳ bằng heuristic đường dài nhất. Heuristic là một chính sách hợp lệ nhưng không chắc tối ưu, nên $\mathbb E[H]\ge\mathbb E[H^*]$. Khoảng tin cậy $\bar H\pm1{,}96\,s/\sqrt N$ là của **kỳ vọng**, không phải khoảng dự đoán cho một sinh viên.

**Phân vị.** Từ phân bố mô phỏng, $P_q=\min\{h:\Pr(H\le h)\ge q\}$ (`distribution_quantile`; giao diện hiện P90), và xác suất xong đúng hạn là $\Pr(H\le H_0)$ với $H_0$ là số kỳ khi không môn nào trượt (`on_time_probability`).

**Hai ví dụ** (7 môn / 22 TC, một môn trượt 30%, các môn còn lại 5%, 1.000 kịch bản, seed 2026; chạy lại ngày 24/12/2026):

| CTĐT, tình trạng | Môn trượt 30% | Còn lại | $H_0$ | $\bar H$ (KTC 95%) | P90 | $\Pr(H\le H_0)$ | $\mathbb E[H^*]$ |
|---|---|---:|---:|---|---:|---:|---:|
| BCSE, chưa học môn nào | VJU2030 | 53 môn | 8 | 8,96 (8,92–8,99) | 10 | 18,1% | – (heuristic) |
| HUST IT1, đã học hết kỳ 6 theo kế hoạch chuẩn | IT3940 | 11 môn | 2 | 2,95 (2,87–3,02) | 4 | 43,0% | 2,94 |

Ở ví dụ HUST, MDP giải 2.048 trạng thái và khuyên đăng ký ở kỳ tới: SSH1151, IT3940, IT4441, IT4501, IT4350, IT4341, EM1010.

**Giới hạn của mô hình.** Xác suất trượt là giả định do người dùng đặt; chưa có dữ liệu để ước lượng. Môn tự chọn bị trượt phải học lại, không được đổi môn khác. Giả thiết độc lập bỏ qua việc sinh viên yếu thường trượt nhiều môn cùng lúc.

---

## Hướng mở rộng 2: Biên Pareto số kỳ – độ đều tín chỉ

Mã nguồn: [`pareto.py`](../core/src/curripath_core/pareto.py). Kiểm thử: [`test_pareto.py`](../core/tests/test_pareto.py).

**Mô hình.** Lấy tập môn $C'$ của lịch ngắn nhất (nhánh cận), tổng $W$ tín chỉ. Với lịch dài $H$ kỳ có tải $w_1,\dots,w_H$, hai mục tiêu cùng cực tiểu là $H$ và độ lệch chuẩn

$$\sigma=\sqrt{\frac1H\sum_{t=1}^H w_t^2-\Bigl(\frac WH\Bigr)^2}.$$

Lịch $a$ *trội* hơn $b$ nếu $H_a\le H_b$, $\sigma_a\le\sigma_b$ và có ít nhất một bất đẳng thức chặt. Biên Pareto là các lịch không bị trội. Phương sai được so sánh bằng phân số chính xác.

**Mệnh đề (cận dưới của độ lệch).** Viết $W=qH+r$ với $0\le r<H$. Khi đó $\sum w_t^2\ge r(q+1)^2+(H-r)q^2$, dấu bằng khi và chỉ khi các $w_t$ hơn kém nhau không quá 1.

*Chứng minh.* Nếu có $w_a\ge w_b+2$ thì thay $(w_a,w_b)$ bằng $(w_a-1,w_b+1)$ giữ nguyên tổng và giảm tổng bình phương đi $2(w_a-w_b-1)\ge2$. Vì vậy bộ số nguyên có tổng bình phương nhỏ nhất phải có các phần tử hơn kém nhau không quá 1, tức gồm $r$ số $q+1$ và $H-r$ số $q$. ∎

Với $H$ cố định, cực tiểu $\sigma$ là cực tiểu $\sum w_t^2$, nên lịch đạt cận này là lịch đều nhất có thể với $H$ kỳ. Khi đó chương trình ghi `balance_proven=True`. Cận bỏ qua mọi ràng buộc khác nên có thể không đạt được.

**Thuật toán.** Với từng $H=H_{\min},\dots,H_{\min}+2$: tìm kiếm cục bộ lặp, mỗi bước dời một môn hoặc đổi chỗ hai môn, chỉ nhận khi lịch vẫn hợp lệ và bộ (tổng bình phương, chênh lệch lớn nhất, độ xa kế hoạch chuẩn) giảm theo thứ tự từ điển. Số lịch là hữu hạn nên mỗi lượt giảm dừng lại. Sau đó xáo trộn ngẫu nhiên và lặp lại tối đa 40 lần với hạt giống cố định.

**Giới hạn.** (a) $C'$ cố định, nên cách chọn môn tự chọn khác có thể cho lịch đều hơn. (b) Điểm không chạm cận dưới là kết quả tốt nhất tìm được, chương trình không khẳng định là nhỏ nhất. (c) Độ đều đo bằng tín chỉ, không xét độ khó của môn.

**Kết quả** ([`pareto.md`](../benchmarks/results/pareto.md)). Trên 4 CTĐT × 3 giới hạn, mọi lịch san đều đều có $\sigma$ nhỏ nhất với tập môn đó: phần lớn chạm cận dưới, số còn lại được CP-SAT chứng minh. Thời gian 0,02–1,29 s. Trên 200 bài ngẫu nhiên, 196 bài đạt $\sigma$ nhỏ nhất (đối chiếu CP-SAT), $\sigma$ vượt nhiều nhất 0,541.

| CTĐT, giới hạn | Lịch ngắn nhất ban đầu $(H;\sigma)$ | Biên Pareto |
|---|---|---|
| BCSE, 7 môn / 22 TC | (8; 3,317) | (8; 0,000) |
| BCSE, 8 môn / 24 TC | (7; 2,603) | (7; 0,452), (8; 0,000) |
| MJM, 8 môn / 24 TC | (8; 3,192) | (8; 1,299), (9; 0,497), (10; 0,490) |
| HUST, 7 môn / 22 TC | (8; 2,872) | (8; 1,323), (9; 0,314) |

---

## Kết quả Thực nghiệm & Chất lượng Kiểm thử (N1–N3, R3, R8)

- **Độ phủ nhánh (Branch Coverage — R3):** `pytest core/tests --cov=curripath_core --cov-branch` đạt **94%** (mỗi mô-đun từ 91%; yêu cầu $\ge 85\%$).
- **Mutation Testing (`mutmut` 3.10, R3):** kiểm thử phát hiện **1.178 / 1.298** đột biến (**90,8%**). Đo ngày 23/12/2026, trước khi có `pareto.py` và định mức theo tín chỉ; mã của ba mô-đun dưới đây không đổi từ đó. CI không đo lại. Chạy lại ngày 24/12/2026 với bộ kiểm thử hiện tại: 1.180 / 1.298 (90,9%), chỉ lệch 2 mutant ở `graph.py`.

  | Mô-đun | Mutant | Killed | Timeout | Survived | Kill rate |
  |---|---:|---:|---:|---:|---:|
  | `graph.py` | 414 | 363 | 3 | 48 | **88,4%** |
  | `electives.py` | 666 | 608 | 5 | 53 | **92,0%** |
  | `ilp.py` | 218 | 194 | 5 | 19 | **91,3%** |
  | **Tổng** | **1.298** | **1.165** | **13** | **120** | **90,8%** |

  - Kill rate = (killed + timeout) / tổng số mutant. Chạy lại: `cd core && pip install -e ".[dev,bench]" && mutmut run`.
  - Trước khi bổ sung test ca biên, `electives.py` và `ilp.py` cộng lại đạt 661 / 884 (74,8%).
  - `graph.py` ở bản v1.0 đo được 367 / 414 (88,6%). Kiểm thử của mô-đun này có phần sinh ngẫu nhiên nên số đo có thể lệch vài mutant giữa các lần chạy.
  - Phần lớn mutant còn sống của `electives.py` và `ilp.py` nằm ở luật trội, thứ tự rẽ nhánh và phép cắt nhánh. Chúng làm tìm kiếm chậm hơn hoặc đi theo thứ tự khác, không làm kết quả sai trên các bộ kiểm thử.
- **N1 (4 chương trình chính thức của 3 trường: VJU BCSE, VJU MJM, UET CS, HUST IT1 K70):** nhánh cận chứng minh được tối ưu ở cả 12 cấu hình đo. Bảng đầy đủ: [`n1_curricula.md`](../benchmarks/results/n1_curricula.md).

  | CTĐT | Kỳ chuẩn | 6 môn / 18 TC | 7 môn / 22 TC | 8 môn / 24 TC |
  |---|---:|---:|---:|---:|
  | VJU BCSE (152 TC) | 8 | 9 | 8 | 7 |
  | VJU MJM (166 TC) | 9 | 11 | 10 | 8 |
  | UET CS (136 TC) | 8 | 8 | 7 | 6 |
  | HUST IT1 (136 TC) | 8 | 9 | 8 | 7 |

  Bỏ các điều kiện do dự án suy ra và kỳ lẻ/chẵn thì 12 kết quả này không đổi. BCSE với 6 môn / 18 TC trước v1.1 là 10 kỳ, vì khi đó khối tự chọn được đếm theo số môn nên phải học 54 môn; đếm đúng theo tín chỉ thì chỉ cần 53 môn.

  **F5:** `rank_failure_risks` với nhánh cận cho đúng cột F5 của bảng N1 ở cả 208 môn của bốn lộ trình (BCSE 32/53, MJM 4/64, UET 5/41, HUST 14/50 môn gây trễ; nhiều nhất 1, 1, 1, 2 kỳ). Với heuristic, MJM và UET không đổi, còn BCSE thành 33/53 và HUST 22/50, tức báo trễ thừa.
- **N2 (`seed=20261212`), bảng đầy đủ: [`n2_scheduling.md`](../benchmarks/results/n2_scheduling.md):**
  - Nhánh cận đúng tối ưu **3.300 / 3.300** đồ thị thuộc bốn họ (1.800 đồ thị đối chiếu CP-SAT, 1.500 đồ thị biết trước giá trị tối ưu).
  - Trên đồ thị ngẫu nhiên, hai heuristic gần như luôn tối ưu: danh sách 318/319 với $k=2$ và 100% với $k=3,4$; Coffman–Graham 100%. Vì vậy họ này không đủ để đánh giá độ lệch.
  - Trên đồ thị có lịch kín (không kỳ nào thừa chỗ), với $k=3,4$ cả hai đạt 99,2–99,4%, lệch nhiều nhất 1 kỳ, tỉ lệ lớn nhất **1,25**. Coffman–Graham với $k=2$ đúng 500/500, khớp định lý.
  - Tìm trường hợp xấu: danh sách lên tới **1,3333** ($k=3$, cận 1,6667) và 1,2 ($k=2$, cận 1,5); Coffman–Graham 1,25 ($k=3$). Không trường hợp nào vượt cận Graham.
  - Hu trên 200 rừng: **200 / 200** tối ưu.
  - Phủ kỹ năng (200 bộ): nhánh cận và quy hoạch nguyên cùng giá trị **200 / 200**; tham lam tối ưu 107/200, tỉ lệ lớn nhất **1,5** (không vượt cận $H(d)$).
- **Máy đo N1–N3 và Pareto:** macOS 27.3 arm64, 11 CPU, Python 3.12.16. Các bản trước v1.1 đo trên cấu hình khác nên thời gian không so trực tiếp được.
- **N3 & R8 (DAG 5.000 đỉnh / 25.000 cạnh, `seed=20261212`):**
  - `dag_reduction_bitset`: median **0.0150 s** (IQR 0.0038 s, 5 lần) — đạt chuẩn `< 60 s`.
  - Baseline Python `set` (trước tối ưu R8): median **0.5425 s** (IQR 0.3351 s, 5 lần; **36.1×** chậm hơn).
  - NetworkX (`transitive_closure_dag` + `transitive_reduction`): median **6.6409 s** (IQR 0.2907 s, 3 lần) — CurriPath nhanh hơn **441.6×** (vượt xa ngưỡng $\ge 10\times$), khớp **19.312 / 19.312** cạnh Hasse.
