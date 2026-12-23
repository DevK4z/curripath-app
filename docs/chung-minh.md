# Chứng minh các định lý của Đề tài 05 (T1–T7)

Tài liệu này chứng minh đầy đủ các kết quả mà CurriPath dựa vào. Mỗi mục nêu phát biểu, chứng minh, và chỉ rõ hàm trong `core/src/curripath_core/` cài đặt kết quả đó.

| Mục | Kết quả | Hàm cài đặt |
|---|---|---|
| [1](#1-thứ-tự-tô-pô-và-tính-không-chu-trình-t1-m6) | Có thứ tự tô pô ⟺ không có chu trình | `topo_sort_kahn`, `topo_sort_dfs` |
| [2](#2-rút-gọn-bắc-cầu-của-dag-là-duy-nhất-t7) | Rút gọn bắc cầu của DAG tồn tại và duy nhất | `dag_reduction_bitset` |
| [3](#3-không-giới-hạn-số-môn-số-kỳ-tối-thiểu-bằng-đường-đi-dài-nhất-t2) | Với $k=\infty$, số kỳ tối thiểu bằng đường đi dài nhất | `schedule_unbounded` |
| [4](#4-cận-dưới-dùng-khi-báo-cáo-t3) | Hai cận dưới của số kỳ | `_admissible_lb_general` |
| [5](#5-cận-graham-2--1k-t4) | List scheduling không quá $(2-1/k)\cdot\text{OPT}$ | `schedule_list_heuristic` |
| [6](#6-thuật-toán-hu-tối-ưu-trên-rừng-in-tree-và-out-tree-t5) | Hu tối ưu trên rừng in-tree, rồi out-tree | `schedule_hu` |
| [7](#7-tham-lam-chvátal-và-cận-hd-t6) | Tham lam không quá $H(d)\cdot\text{OPT}$ | `recommend_electives_greedy` |
| [8](#8-mô-hình-quy-hoạch-nguyên-của-bài-toán-phủ-kỹ-năng-t6) | Quy hoạch nguyên cho bài toán phủ kỹ năng | `recommend_electives_ilp` |

## 0. Ký hiệu

- $C'$ là tập $n$ học phần cần xếp, $R$ là quan hệ tiên quyết trên $C'$. Đồ thị $G=(C',R)$ hữu hạn và không có chu trình (DAG).
- $R^+$ là bao đóng bắc cầu: $(u,v)\in R^+$ khi có đường đi từ $u$ đến $v$ dùng ít nhất một cạnh. Khi đó gọi $u$ là *tổ tiên* của $v$, viết $u\prec v$. Vì $G$ không có chu trình nên $\prec$ là thứ tự bộ phận chặt.
- Một *lịch* là ánh xạ $s:C'\to\{1,2,\dots\}$ thỏa $s(u)<s(v)$ với mọi $(u,v)\in R$, và mỗi kỳ có không quá $k$ môn. *Độ dài* của lịch là $\max_v s(v)$. $T^*$ là độ dài nhỏ nhất.
- *Độ dài của một đường đi* tính bằng **số đỉnh**. $\ell$ là độ dài đường đi dài nhất của $G$.

Từ $s(u)<s(v)$ trên mỗi cạnh suy ra ngay $s(u)<s(v)$ với mọi $u\prec v$. Các mục 3–6 xét đúng mô hình này: mỗi môn chiếm một suất, không có giới hạn tín chỉ, kỳ chẵn/lẻ hay môn song hành.

---

## 1. Thứ tự tô pô và tính không chu trình (T1, M6)

**Định lý 1.** Đồ thị có hướng hữu hạn $G$ có thứ tự tô pô khi và chỉ khi $G$ không có chu trình.

*Chứng minh.*

(⇒) Giả sử $\text{pos}$ là thứ tự tô pô và có chu trình $v_1\to v_2\to\dots\to v_r\to v_1$. Khi đó $\text{pos}(v_1)<\text{pos}(v_2)<\dots<\text{pos}(v_r)<\text{pos}(v_1)$, mâu thuẫn.

(⇐) Giả sử $G$ không có chu trình. Trước hết, mọi đồ thị con khác rỗng của $G$ có đỉnh bậc vào bằng 0: nếu không, xuất phát từ một đỉnh bất kỳ rồi đi ngược cạnh vào mãi; vì số đỉnh hữu hạn nên phải gặp lại một đỉnh, tạo thành chu trình. Vậy có thể lần lượt lấy ra một đỉnh bậc vào 0, xóa nó, rồi lặp lại trên phần còn lại (phần còn lại vẫn không có chu trình). Thứ tự lấy ra là thứ tự tô pô, vì khi $v$ được lấy ra thì mọi $u$ với $(u,v)\in R$ đã được lấy ra trước. ∎

Đây chính là thuật toán Kahn. Định lý này cũng được máy kiểm chứng bằng Lean 4 trong [`lean/CurriPath/TopoAcyclic.lean`](../lean/CurriPath/TopoAcyclic.lean) (`hasTopoOrder_iff_acyclic`, không dùng `sorry`).

---

## 2. Rút gọn bắc cầu của DAG là duy nhất (T7)

Một *rút gọn bắc cầu* của $G$ là một quan hệ $F\subseteq C'\times C'$ có $F^+=R^+$ và tối tiểu: không tập con thực sự nào của $F$ có cùng bao đóng.

Đặt
$$H=\{(u,v)\in R^+ \;:\; \text{không có } w \text{ sao cho } (u,w)\in R^+ \text{ và } (w,v)\in R^+\}.$$

**Bổ đề 2.1.** Nếu $F^+=R^+$ thì $H\subseteq F$.

*Chứng minh.* Lấy $(u,v)\in H$. Vì $(u,v)\in F^+$ nên có đường đi $u=x_0,x_1,\dots,x_r=v$ gồm các cạnh của $F$, $r\ge1$. Nếu $r\ge2$ thì $w=x_1$ thỏa $(u,w)\in F^+=R^+$ và $(w,v)\in F^+=R^+$, trái với $(u,v)\in H$. Vậy $r=1$, tức $(u,v)\in F$. ∎

**Bổ đề 2.2.** $H^+=R^+$.

*Chứng minh.* Vì $H\subseteq R^+$ và $R^+$ bắc cầu nên $H^+\subseteq R^+$.

Ngược lại, với $(u,v)\in R^+$, gọi $\lambda(u,v)\ge1$ là số cạnh của đường đi dài nhất từ $u$ đến $v$ trong $G$. Số này hữu hạn vì $G$ hữu hạn và không có chu trình. Ta chứng minh $(u,v)\in H^+$ bằng quy nạp theo $\lambda(u,v)$.

- Nếu $(u,v)\in H$ thì xong. Trường hợp $\lambda(u,v)=1$ luôn rơi vào đây, vì một đỉnh trung gian $w$ sẽ cho đường đi có ít nhất 2 cạnh.
- Nếu $(u,v)\notin H$ thì có $w$ với $(u,w),(w,v)\in R^+$. Nối hai đường đi dài nhất lại được $\lambda(u,w)+\lambda(w,v)\le\lambda(u,v)$. Cả hai số hạng đều $\ge1$ nên đều nhỏ hơn $\lambda(u,v)$. Theo giả thiết quy nạp, $(u,w)$ và $(w,v)$ thuộc $H^+$, do đó $(u,v)\in H^+$. ∎

**Định lý 2.** Mọi DAG hữu hạn có đúng một rút gọn bắc cầu, đó là $H$. Hơn nữa $H\subseteq R$.

*Chứng minh.* Theo Bổ đề 2.2, $H^+=R^+$. Theo Bổ đề 2.1, mọi $F$ có cùng bao đóng đều chứa $H$, nên không tập con thực sự nào của $H$ có cùng bao đóng: $H$ là một rút gọn bắc cầu. Nếu $F$ là một rút gọn bắc cầu bất kỳ thì $H\subseteq F$ và $H^+=F^+$; do $F$ tối tiểu nên $F=H$. Áp dụng Bổ đề 2.1 với $F=R$ được $H\subseteq R$. ∎

**Hệ quả 2.3 (công thức dùng trong code).** $H=\{(u,v)\in R:\text{không có } w \text{ với } (u,w)\in R \text{ và } (w,v)\in R^+\}$.

*Chứng minh.* Vì $H\subseteq R$, chỉ cần xét $(u,v)\in R$ và chứng minh: có $w$ với $(u,w),(w,v)\in R^+$ khi và chỉ khi có $w'$ với $(u,w')\in R$, $(w',v)\in R^+$. Chiều từ phải sang trái hiển nhiên. Chiều ngược lại: lấy $w'$ là đỉnh thứ hai trên một đường đi từ $u$ đến $w$; khi đó $(u,w')\in R$, và $w'=w$ hoặc $w'\prec w\prec v$, nên $(w',v)\in R^+$. ∎

`dag_reduction_bitset` duyệt các đỉnh theo thứ tự tô pô ngược. Với mỗi $u$, nó lấy hợp bitset của $\{v:(w',v)\in R^+\}$ trên mọi cạnh $(u,w')$, rồi giữ lại cạnh $(u,v)$ khi $v$ không thuộc hợp đó. Đây đúng là điều kiện của Hệ quả 2.3.

**Không thể bỏ giả thiết "không có chu trình".** Với ba đỉnh đôi một đến được nhau, cả $\{1\to2,2\to3,3\to1\}$ lẫn $\{1\to3,3\to2,2\to1\}$ đều có cùng bao đóng và đều tối tiểu, nên rút gọn không duy nhất.

---

## 3. Không giới hạn số môn: số kỳ tối thiểu bằng đường đi dài nhất (T2)

Định nghĩa bằng quy hoạch động theo thứ tự tô pô:
$$\sigma(v)=\begin{cases}1 & \text{nếu } v \text{ không có môn tiên quyết trong } C',\\ 1+\max\limits_{(u,v)\in R}\sigma(u) & \text{nếu ngược lại.}\end{cases}$$

**Bổ đề 3.1.** $\sigma(v)$ bằng số đỉnh của đường đi dài nhất kết thúc tại $v$.

*Chứng minh.* Quy nạp theo thứ tự tô pô. Nếu $v$ không có cạnh vào thì đường đi duy nhất kết thúc tại $v$ gồm một đỉnh. Nếu có, đường đi dài nhất kết thúc tại $v$ gồm một đường đi kết thúc tại một tiền nhiệm $u$ nào đó, cộng thêm $v$. Độ dài lớn nhất là $1+\max_u\sigma(u)$ theo giả thiết quy nạp. ∎

**Định lý 3.** Khi $k=\infty$, $T^*=\ell$, và $\sigma$ là một lịch tối ưu. Hơn nữa, $\sigma$ xếp *mọi* môn vào kỳ sớm nhất có thể: $s(v)\ge\sigma(v)$ với mọi lịch $s$ và mọi $v$.

*Chứng minh.*

*Cận dưới.* Gọi $v_1\to v_2\to\dots\to v_\ell$ là một đường đi dài nhất. Trong lịch $s$ bất kỳ, $1\le s(v_1)<s(v_2)<\dots<s(v_\ell)$ là các số nguyên, nên $s(v_\ell)\ge\ell$. Vậy $T^*\ge\ell$.

*Đạt được.* Với mọi $(u,v)\in R$ ta có $\sigma(v)\ge1+\sigma(u)>\sigma(u)$, nên $\sigma$ là lịch hợp lệ. Độ dài của nó là $\max_v\sigma(v)=\ell$ theo Bổ đề 3.1. Vậy $T^*\le\ell$.

*Sớm nhất.* Áp dụng lập luận cận dưới cho đường đi dài nhất kết thúc tại $v$, được $s(v)\ge\sigma(v)$. ∎

Mỗi đỉnh và mỗi cạnh được xét một lần, nên độ phức tạp là $O(n+|R|)$.

**Có môn tự chọn.** Gọi $\sigma(v)$ là độ sâu tính trên toàn bộ các môn chưa học. Nếu $S$ chứa mọi môn tiên quyết của các môn trong nó thì mọi đường đi kết thúc tại $v\in S$ đều nằm trong $S$, nên độ sâu của $v$ trong $S$ vẫn là $\sigma(v)$, và số kỳ tối thiểu của $S$ là $\max_{v\in S}\sigma(v)$. Do đó số kỳ tối thiểu trên mọi cách chọn là ngưỡng $D$ nhỏ nhất sao cho có cách chọn hợp lệ chỉ dùng các môn có $\sigma\le D$. `schedule_unbounded` tăng dần $D$ và dừng ở cách chọn đầu tiên tìm được.

---

## 4. Cận dưới dùng khi báo cáo (T3)

**Mệnh đề 4.** $T^*\ge\max\left(\ell,\lceil n/k\rceil\right)$. Tổng quát hơn, gọi *mức* $\lambda(v)$ là số đỉnh của đường đi dài nhất bắt đầu từ $v$, và $N_{\ge i}$ là số môn có mức $\ge i$. Khi đó với mọi $i\in\{1,\dots,\ell\}$:
$$T^*\ \ge\ (i-1)+\left\lceil N_{\ge i}/k\right\rceil.$$

*Chứng minh.* $T^*\ge\ell$ đã có ở Định lý 3, vì giới hạn số môn chỉ thu hẹp tập lịch. Với cận thứ hai, $N_{\ge i}$ môn cần ít nhất $\lceil N_{\ge i}/k\rceil$ kỳ, nên có môn $x$ với $\lambda(x)\ge i$ và $s(x)\ge\lceil N_{\ge i}/k\rceil$. Từ $x$ còn một đường đi có ít nhất $i-1$ đỉnh nữa phía sau, mỗi đỉnh cần thêm ít nhất một kỳ. Lấy $i=1$ được $\lceil n/k\rceil$; lấy $i=\ell$ được ít nhất $\ell-1+1=\ell$. ∎

**Mệnh đề 4′ (cận môn nặng).** Cho cả giới hạn số môn $k$ và giới hạn tín chỉ $L$. Gọi $B=\{b_1,\dots,b_r\}$ là các môn đôi một không học chung kỳ được, nghĩa là $\mathrm{tc}(b_i)+\mathrm{tc}(b_j)>L$. Với mỗi $b\in B$, gọi $\mathrm{occ}(b)\le k$ là $1$ cộng số môn nhiều nhất trong các môn cần học có tổng tín chỉ không quá $L-\mathrm{tc}(b)$, và không quá $k-1$ môn. Khi đó
$$T^*\ \ge\ r+\left\lceil \frac{\max\left(0,\ n-\sum_{b\in B}\mathrm{occ}(b)\right)}{k}\right\rceil.$$

*Chứng minh.* Các môn của $B$ nằm ở $r$ kỳ khác nhau. Kỳ chứa $b$ có nhiều nhất $\mathrm{occ}(b)$ môn, nên $r$ kỳ đó chứa nhiều nhất $\sum\mathrm{occ}(b)$ môn. Các môn còn lại nằm ở những kỳ khác, mỗi kỳ nhiều nhất $k$ môn. ∎

Số $\mathrm{occ}(b)$ tính được bằng cách lấy lần lượt các môn ít tín chỉ nhất: nếu $m$ môn nào đó vừa với $L-\mathrm{tc}(b)$ thì $m$ môn ít tín chỉ nhất cũng vừa. Khi chưa chọn môn tự chọn, chương trình thay $m_j$ môn của mỗi nhóm bằng $m_j$ môn ít tín chỉ nhất của nhóm; từng tín chỉ chỉ giảm, nên $\mathrm{occ}$ chỉ tăng và cận vẫn đúng. Ví dụ BCSE với $k=6$, $L=17$: có 53 môn, 152 tín chỉ và khóa luận 10 tín chỉ, $\mathrm{occ}=4$, nên $T^*\ge 1+\lceil 49/6\rceil=10$, trong khi $\lceil 53/6\rceil=\lceil 152/17\rceil=9$.

**Nhóm tự chọn định mức theo tín chỉ.** Nhóm $G_j$ có thể yêu cầu ít nhất $R_j$ tín chỉ thay cho đúng $m_j$ môn. Gọi một cách chọn $S$ là *tối tiểu* nếu không bỏ được tập con khác rỗng nào của các môn tự chọn không bị bắt buộc trong $S$ mà phần còn lại vẫn đóng theo tiên quyết, song hành và vẫn đủ mọi định mức.

**Mệnh đề 4″.** Có lịch tối ưu mà cách chọn là tối tiểu.

*Chứng minh.* Trong các lịch tối ưu, lấy lịch có ít môn nhất. Nếu $S$ không tối tiểu, bỏ tập con đó khỏi lịch. Môn còn lại vẫn có đủ môn tiên quyết và song hành ở đúng các kỳ cũ, còn số môn và số tín chỉ mỗi kỳ không tăng. Lịch mới hợp lệ, không dài hơn và ít môn hơn, mâu thuẫn. ∎

Vì vậy chương trình chỉ duyệt các cách chọn tối tiểu. Khi chưa chọn, cận dưới dùng hai số cho mỗi nhóm:

- *Số môn:* nhóm cần ít nhất $p_j$ môn, với $p_j$ nhỏ nhất sao cho $p_j$ môn nhiều tín chỉ nhất đạt $R_j$. Chỉ giữ lại $p_j$ môn bất kỳ của mỗi nhóm trong lịch rồi áp dụng Mệnh đề 4′, với tín chỉ của chúng thay bằng $p_j$ môn ít tín chỉ nhất, thì được một cận đúng.
- *Số tín chỉ:* nhóm tốn ít nhất tổng tín chỉ nhỏ nhất $\ge R_j$ mà một tập con của nhóm tạo được, tính bằng quy hoạch động.

**Nhận xét (môn tự chọn hoán đổi được).** Nếu hai môn tự chọn cùng nhóm, cùng số tín chỉ, cùng tính chẵn/lẻ, cùng tập tiên quyết và song hành chưa học, cùng kỳ sớm nhất, và không môn nào phụ thuộc vào chúng, thì đổi chỗ hai môn trong một lịch hợp lệ cho một lịch hợp lệ cùng độ dài. Vì vậy chỉ cần xét một tập đại diện cho mỗi cách chọn số môn từ từng loại mà vẫn giữ giá trị tối ưu.

---

## 5. Cận Graham $2-1/k$ (T4)

*List scheduling* với một danh sách ưu tiên bất kỳ: lần lượt ở các kỳ $t=1,2,\dots$, gọi $A_t$ là tập môn *sẵn sàng* (chưa xếp, mọi môn tiên quyết đã nằm ở các kỳ trước $t$), xếp $\min(k,|A_t|)$ môn đứng trước nhất trong danh sách. Gọi $T$ là số kỳ thu được.

Gọi một kỳ là *đầy* nếu có đúng $k$ môn, *vơi* nếu có ít hơn $k$. Ở kỳ vơi, mọi môn sẵn sàng đều được xếp. Mỗi kỳ có ít nhất một môn, vì phần còn lại khác rỗng của một DAG luôn có môn sẵn sàng (Định lý 1).

**Bổ đề 5.1.** Nếu kỳ $t$ vơi và $s(v)>t$ thì có tổ tiên $x\prec v$ với $s(x)=t$.

*Chứng minh.* Xét $W=\{x: (x=v \text{ hoặc } x\prec v) \text{ và } s(x)\ge t\}$. $W$ khác rỗng vì chứa $v$. Lấy $x\in W$ tối tiểu theo $\prec$. Mọi môn tiên quyết của $x$ là tổ tiên của $v$ nhưng không thuộc $W$, nên đều nằm ở kỳ trước $t$. Vì $s(x)\ge t$ nên đầu kỳ $t$ môn $x$ chưa xếp, tức $x$ sẵn sàng ở kỳ $t$. Kỳ $t$ vơi nên $x$ được xếp ngay ở kỳ $t$: $s(x)=t$. Vì $s(v)>t$ nên $x\ne v$, do đó $x\prec v$. ∎

**Định lý 5 (Graham).** Với mọi danh sách ưu tiên, $T\le\left(2-\dfrac1k\right)T^*$.

*Chứng minh.* Gọi $f$ là số kỳ đầy và $p$ là số kỳ vơi, $T=f+p$.

*Bước 1: $p\le T^*$.* Nếu $p=0$ thì hiển nhiên. Nếu không, gọi các kỳ vơi là $t_1<t_2<\dots<t_p$. Lấy một môn $c_p$ ở kỳ $t_p$. Áp dụng Bổ đề 5.1 cho kỳ $t_{p-1}$ và môn $c_p$ được $c_{p-1}\prec c_p$ ở kỳ $t_{p-1}$. Lặp lại, ta có dây chuyền $c_1\prec c_2\prec\dots\prec c_p$. Trong lịch tối ưu, $p$ môn này phải nằm ở $p$ kỳ khác nhau, nên $T^*\ge p$.

*Bước 2: đếm số môn.* Các kỳ đầy chứa $kf$ môn, mỗi kỳ vơi có ít nhất 1 môn, nên $n\ge kf+p$. Lịch tối ưu chứa không quá $k$ môn mỗi kỳ, nên $n\le kT^*$. Suy ra $f\le T^*-\dfrac pk$.

*Kết luận.*
$$T=f+p\ \le\ T^*+p\left(1-\frac1k\right)\ \le\ T^*+T^*\left(1-\frac1k\right)=\left(2-\frac1k\right)T^*.\qquad∎$$

**Cận này không cải thiện được cho danh sách tùy ý.** Lấy một dây chuyền $k$ môn và $k(k-1)$ môn độc lập. Lịch tối ưu dài $k$: mỗi kỳ một môn của dây chuyền và $k-1$ môn độc lập. Nếu danh sách đặt các môn độc lập trước, chúng lấp đầy $k-1$ kỳ đầu, rồi dây chuyền cần thêm $k$ kỳ. Tổng cộng $2k-1$ kỳ, tỉ lệ đúng bằng $2-1/k$.

**Phạm vi áp dụng.**
- `schedule_list_heuristic` là list scheduling với ưu tiên "đường đi còn lại dài nhất", nên Định lý 5 áp dụng khi chỉ có giới hạn $k$.
- Coffman–Graham cũng là list scheduling (danh sách là nhãn giảm dần) nên cũng thỏa cận này. Với $k=2$ nó tối ưu (Coffman và Graham, 1972; ở đây chỉ trích dẫn, không chứng minh lại).
- Khi có thêm giới hạn tín chỉ, kỳ chẵn/lẻ hoặc môn song hành, một kỳ có thể vơi dù vẫn còn môn sẵn sàng. Bổ đề 5.1 không còn đúng, nên phần mềm không khẳng định cận này cho trường hợp đó.

---

## 6. Thuật toán Hu tối ưu trên rừng in-tree và out-tree (T5)

*Rừng in-tree* là DAG mà mỗi đỉnh có **nhiều nhất một** cạnh ra. *Mức* $\lambda(v)$ là số đỉnh trên đường đi từ $v$ đến gốc cây của nó, nên gốc có mức 1, và nếu $(u,v)\in R$ thì $\lambda(u)=\lambda(v)+1$.

*Thuật toán Hu*: là list scheduling, trong đó môn sẵn sàng có **mức cao hơn** được ưu tiên.

Ký hiệu $T$ là số kỳ của lịch Hu. Với $t\le T$, gọi $h_t$ là mức cao nhất trong các môn chưa xếp ở đầu kỳ $t$.

**Bổ đề 6.1.** Với $1\le t<T$: $h_{t+1}\in\{h_t-1,\,h_t\}$.

*Chứng minh.* Tập môn chưa xếp chỉ nhỏ đi nên $h_{t+1}\le h_t$. Nếu $h_t=1$ thì $h_{t+1}\ge1=h_t$, vì ở đầu kỳ $t+1\le T$ vẫn còn môn chưa xếp. Nếu $h_t>1$, lấy $x$ chưa xếp ở đầu kỳ $t$ với $\lambda(x)=h_t$. Môn đứng ngay sau $x$ có mức $h_t-1$ và không thể học cùng kỳ hay trước $x$, nên đầu kỳ $t+1$ nó vẫn chưa xếp. Vậy $h_{t+1}\ge h_t-1$. ∎

**Bổ đề 6.2.** Cố định mức $h$, gọi $B_t$ là tập môn sẵn sàng ở kỳ $t$ có mức $\ge h$. Nếu $|B_t|<k$ thì $|B_{t+1}|\le|B_t|$.

*Chứng minh.* Các môn mức $\ge h$ được ưu tiên trước mọi môn mức $<h$, và chỉ có $|B_t|<k$ môn như vậy, nên tất cả $B_t$ được xếp ở kỳ $t$. Do đó mỗi $y\in B_{t+1}$ phải vừa trở thành sẵn sàng, tức có một môn tiên quyết $x_y$ được xếp ở kỳ $t$. Ta có $\lambda(x_y)=\lambda(y)+1>h$ nên $x_y\in B_t$. Vì mỗi đỉnh có nhiều nhất một cạnh ra, các $x_y$ của những $y$ khác nhau là khác nhau. Vậy $y\mapsto x_y$ là đơn ánh từ $B_{t+1}$ vào $B_t$. ∎

**Định lý 6.** Trên rừng in-tree, lịch Hu tối ưu, và
$$T^*=\max_{1\le i\le\ell}\left(i-1+\left\lceil N_{\ge i}/k\right\rceil\right).$$

*Chứng minh.* Theo Mệnh đề 4, chỉ cần chỉ ra một mức $h$ có $T\le h-1+\lceil N_{\ge h}/k\rceil$. Khi đó $T\le h-1+\lceil N_{\ge h}/k\rceil\le\max_i(\cdots)\le T^*\le T$, nên tất cả bằng nhau.

Đặt $g(t)=t-1+h_t$ với $1\le t\le T$. Theo Bổ đề 6.1, $g(t+1)-g(t)\in\{0,1\}$. Ở kỳ cuối, mọi môn còn lại đều được xếp nên không môn nào là tiên quyết của môn khác; nếu một môn còn lại có mức $>1$ thì môn đứng sau nó cũng còn lại, mâu thuẫn. Vậy $h_T=1$ và $g(T)=T$. Gọi $t$ là chỉ số nhỏ nhất có $g(t)=T$, và đặt $h=h_t$, tức $T=t-1+h$.

*Trường hợp $t=1$.* Khi đó $T=h_1=\ell$, và $h-1+\lceil N_{\ge h}/k\rceil\ge h-1+1=T$.

*Trường hợp $t>1$.* Đặt $t'=t-1$. Do $t$ nhỏ nhất và $g$ tăng mỗi bước không quá 1, $g(t')=T-1$, suy ra $h_{t'}=h_t=h$.

- Ở đầu kỳ $t'$, mức cao nhất còn lại là $h$. Mọi môn mức $h$ còn lại đều sẵn sàng, vì môn tiên quyết của chúng có mức $h+1$ nên đã xếp xong. Vì $h_t=h$, sau kỳ $t'$ vẫn còn ít nhất một môn mức $h$ chưa xếp. Môn này đã sẵn sàng ở kỳ $t'$ mà không được chọn, nên kỳ $t'$ có đủ $k$ môn, và các môn đó đều có mức $\ge h$. Nói riêng, $|B_{t'}|\ge k+1$.
- Với mọi kỳ $r<t'$, ta có $|B_r|\ge k$: nếu $|B_r|<k$ thì áp dụng Bổ đề 6.2 liên tiếp được $|B_{t'}|\le\dots\le|B_r|<k$, mâu thuẫn. Vì mức cao được ưu tiên nên kỳ $r$ xếp đúng $k$ môn mức $\ge h$.

Vậy $t'$ kỳ đầu xếp $kt'$ môn mức $\ge h$, và sau đó vẫn còn ít nhất một môn mức $h$. Do đó $N_{\ge h}\ge kt'+1$, nên $\lceil N_{\ge h}/k\rceil\ge t'+1=t$ và $h-1+\lceil N_{\ge h}/k\rceil\ge h-1+t=T$. ∎

### Out-tree bằng cách đảo chiều

*Rừng out-tree* là DAG mà mỗi đỉnh có nhiều nhất một cạnh **vào**. Đặt $R^{-1}=\{(v,u):(u,v)\in R\}$.

**Định lý 6′.** $s$ là lịch hợp lệ dài không quá $T$ của $(C',R)$ khi và chỉ khi $s'(v)=T+1-s(v)$ là lịch hợp lệ dài không quá $T$ của $(C',R^{-1})$. Do đó, chạy Hu trên $R^{-1}$ rồi đảo thứ tự các kỳ sẽ cho lịch tối ưu của rừng out-tree.

*Chứng minh.* Phép $x\mapsto T+1-x$ là song ánh của $\{1,\dots,T\}$ lên chính nó và đảo ngược thứ tự. Với $(u,v)\in R$: $s(u)<s(v)\iff s'(v)<s'(u)$, đúng là ràng buộc của cạnh $(v,u)\in R^{-1}$. Số môn ở kỳ $t$ của $s$ bằng số môn ở kỳ $T+1-t$ của $s'$, nên giới hạn $k$ được giữ nguyên. Áp dụng phép biến đổi hai lần trở về lịch ban đầu, nên đây là tương ứng một-một và hai bài toán có cùng giá trị tối ưu. Đảo chiều các cạnh của rừng out-tree được rừng in-tree, nên Định lý 6 áp dụng được cho $R^{-1}$. ∎

Phép đảo không giữ được ràng buộc kỳ chẵn/lẻ và môn song hành, nên `schedule_hu` chỉ dùng cho mô hình ở mục 0.

---

## 7. Tham lam Chvátal và cận $H(d)$ (T6)

Cho tập kỹ năng hữu hạn $U$ cần phủ. Mỗi môn tự chọn $c$ phủ tập $S_c\subseteq U$ và có số tín chỉ $w_c>0$, với $\bigcup_cS_c=U$. Cần tìm tập môn $X$ phủ $U$ có $\sum_{c\in X}w_c$ nhỏ nhất, gọi giá trị đó là $\text{OPT}$. Đặt $d=\max_c|S_c|$ và $H(m)=1+\frac12+\dots+\frac1m$.

*Tham lam*: khi tập chưa phủ $V$ khác rỗng, chọn môn $c$ có $S_c\cap V\ne\varnothing$ và $\dfrac{w_c}{|S_c\cap V|}$ nhỏ nhất, rồi bỏ $S_c$ khỏi $V$.

Khi $c$ được chọn, chia đều $w_c$ cho các kỹ năng **mới** được phủ: mỗi $e\in S_c\cap V$ nhận *giá* $\pi(e)=\dfrac{w_c}{|S_c\cap V|}$. Mỗi kỹ năng được phủ lần đầu đúng một lần, nên tổng số tín chỉ tham lam chọn là $\sum_{e\in U}\pi(e)$.

**Bổ đề 7.1.** Với mọi môn $c$: $\displaystyle\sum_{e\in S_c}\pi(e)\le H(|S_c|)\,w_c$.

*Chứng minh.* Xếp các kỹ năng của $S_c$ theo thứ tự được phủ: $e_1,e_2,\dots,e_q$ (phủ cùng lúc thì xếp tùy ý). Xét bước tham lam phủ $e_i$, với $V$ là tập chưa phủ ngay trước bước đó. Lúc này $e_i,e_{i+1},\dots,e_q$ đều chưa được phủ, nên $|S_c\cap V|\ge q-i+1$. Môn $c$ là một lựa chọn có thể ở bước đó, mà tham lam chọn tỉ lệ nhỏ nhất, nên
$$\pi(e_i)\le\frac{w_c}{|S_c\cap V|}\le\frac{w_c}{q-i+1}.$$
Cộng theo $i=1,\dots,q$ được $\sum_i\pi(e_i)\le w_c\sum_{i=1}^q\frac1{q-i+1}=H(q)\,w_c$. ∎

**Định lý 7 (Chvátal, 1979).** Tham lam dùng không quá $H(d)\cdot\text{OPT}$ tín chỉ.

*Chứng minh.* Gọi $X^*$ là một cách phủ tối ưu. Mỗi $e\in U$ thuộc ít nhất một $S_c$ với $c\in X^*$, và $\pi(e)>0$, nên
$$\sum_{e\in U}\pi(e)\ \le\ \sum_{c\in X^*}\sum_{e\in S_c}\pi(e)\ \le\ \sum_{c\in X^*}H(|S_c|)\,w_c\ \le\ H(d)\sum_{c\in X^*}w_c=H(d)\cdot\text{OPT}.\qquad∎$$

**Cận gần như đạt được.** Lấy $U=\{e_1,\dots,e_d\}$, các môn $c_i$ chỉ phủ $e_i$ với trọng số $1/i$, và môn $c_0$ phủ cả $U$ với trọng số $1+\varepsilon$. Ở bước đầu, $c_0$ có tỉ lệ $(1+\varepsilon)/d>1/d$, nên tham lam chọn $c_d$. Tiếp theo $(1+\varepsilon)/(d-1)>1/(d-1)$ nên chọn $c_{d-1}$, và cứ thế. Tổng là $H(d)$, còn tối ưu là $1+\varepsilon$. Nhân mọi trọng số với một bội chung thích hợp được số tín chỉ nguyên.

---

## 8. Mô hình quy hoạch nguyên của bài toán phủ kỹ năng (T6)

Đặt biến $x_c\in\{0,1\}$, bằng 1 khi chọn môn $c$:
$$\min\ \sum_c w_cx_c\qquad\text{với}\qquad\sum_{c:\,e\in S_c}x_c\ge1\ \ \forall e\in U,\qquad x_c\in\{0,1\}.\tag{ILP}$$

Nghiệm của (ILP) tương ứng một-một với các cách phủ $U$, và hàm mục tiêu là tổng số tín chỉ. Vậy giá trị tối ưu của (ILP) bằng $\text{OPT}$.

Bỏ điều kiện nguyên được bài toán tuyến tính (LP) với $x_c\ge0$, và đối ngẫu của nó:
$$\max\ \sum_{e\in U}y_e\qquad\text{với}\qquad\sum_{e\in S_c}y_e\le w_c\ \ \forall c,\qquad y_e\ge0.\tag{D}$$

**Mệnh đề 8.**
1. Có thể bỏ ràng buộc $x_c\le1$ trong (LP) mà không đổi giá trị tối ưu.
2. Với $y$ bất kỳ thỏa (D): $\sum_ey_e\le\text{OPT}$. Vì $w_c$ nguyên, $\left\lceil\sum_ey_e\right\rceil\le\text{OPT}$.

*Chứng minh.* (1) Nếu $x_c>1$ thì giảm $x_c$ về 1 vẫn giữ đúng mọi ràng buộc có chứa $x_c$ (các biến khác không âm) và làm giảm mục tiêu. (2) Với $X$ là một cách phủ bất kỳ, $\sum_{e\in U}y_e\le\sum_{c\in X}\sum_{e\in S_c}y_e\le\sum_{c\in X}w_c$. ∎

**Thuật toán `recommend_electives_ilp`** là nhánh-cận trên LP, tự cài đặt và tính bằng phân số chính xác nên không có sai số làm tròn:

1. Giải (D) bằng đơn hình. Vì $w_c>0$ nên $y=0$ khả thi, không cần pha 1. Quy tắc Bland bảo đảm thuật toán dừng. Nghiệm $x$ của (LP) đọc từ hệ số của các biến bù trong hàng mục tiêu.
2. Nếu $x$ nguyên, đó là nghiệm tối ưu của nút. Nếu $\lceil\text{LP}\rceil$ không nhỏ hơn nghiệm tốt nhất đang có thì cắt nhánh, đúng đắn theo Mệnh đề 8.
3. Nếu không, chọn biến phân số $x_c$ và xét hai nhánh $x_c=1$ (bỏ các kỹ năng $S_c$, cộng $w_c$) và $x_c=0$ (bỏ môn $c$). Hai nhánh chia hết mọi nghiệm nguyên, và mỗi nhánh bớt một biến, nên thuật toán dừng với nghiệm tối ưu.

**Liên hệ với Định lý 7.** Theo Bổ đề 7.1, $y_e=\pi(e)/H(d)$ thỏa (D). Vậy tham lam không quá $H(d)$ lần giá trị của (LP), mạnh hơn phát biểu của Định lý 7.

---

## Tài liệu tham khảo

- A. V. Aho, M. R. Garey, J. D. Ullman (1972). *The transitive reduction of a directed graph*. SIAM J. Comput. 1(2).
- V. Chvátal (1979). *A greedy heuristic for the set-covering problem*. Math. Oper. Res. 4(3).
- E. G. Coffman, R. L. Graham (1972). *Optimal scheduling for two-processor systems*. Acta Informatica 1.
- R. L. Graham (1969). *Bounds on multiprocessing timing anomalies*. SIAM J. Appl. Math. 17(2).
- T. C. Hu (1961). *Parallel sequencing and assembly line problems*. Oper. Res. 9(6).
