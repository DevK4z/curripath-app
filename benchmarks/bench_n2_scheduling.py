from __future__ import annotations

import json
import math
import platform
import random
import re
import statistics
import sys
import time
from pathlib import Path

from ortools.sat.python import cp_model

from curripath_core import (
    Course,
    Curriculum,
    ScheduleConstraints,
    recommend_electives_exact,
    recommend_electives_greedy,
    recommend_electives_ilp,
    schedule_branch_and_bound,
    schedule_coffman_graham,
    schedule_hu,
    schedule_list_heuristic,
)

ROOT = Path(__file__).resolve().parents[1]
RESULTS_DIR = ROOT / "benchmarks" / "results"
SEED = 20261212


def _iqr(values: list[float]) -> tuple[float, float]:
    if not values:
        return 0.0, 0.0
    s = sorted(values)
    med = statistics.median(s)
    if len(s) < 4:
        return med, s[-1] - s[0]
    qs = statistics.quantiles(s, n=4)
    return med, qs[2] - qs[0]


def _harmonic(d: int) -> float:
    return sum(1.0 / i for i in range(1, max(1, d) + 1))


def _solve_cpsat_unit(n: int, edges: list[tuple[int, int]], k: int, time_limit: float = 5.0) -> tuple[int, float]:
    t0 = time.perf_counter()
    # Compute exact EST / tail for tight CP-SAT variable domains (purely redundant valid inequalities)
    preds: list[list[int]] = [[] for _ in range(n)]
    succs: list[list[int]] = [[] for _ in range(n)]
    for u, v in edges:
        preds[v].append(u)
        succs[u].append(v)
    est = [1] * n
    for i in range(n):
        if preds[i]:
            est[i] = 1 + max(est[p] for p in preds[i])
    tail = [1] * n
    for i in range(n - 1, -1, -1):
        if succs[i]:
            tail[i] = 1 + max(tail[s] for s in succs[i])
    lb_trivial = max(math.ceil(n / k), max(est) if est else 1)

    model = cp_model.CpModel()
    terms = [model.new_int_var(est[i], n, f"t_{i}") for i in range(n)]
    cmax = model.new_int_var(lb_trivial, n, "cmax")
    for i in range(n):
        model.add(terms[i] + tail[i] - 1 <= cmax)
    for u, v in edges:
        model.add(terms[u] < terms[v])

    intervals = [model.new_fixed_size_interval_var(terms[i], 1, f"iv_{i}") for i in range(n)]
    model.add_cumulative(intervals, [1] * n, k)
    model.minimize(cmax)

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.num_search_workers = 1
    status = solver.solve(model)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    assert status == cp_model.OPTIMAL, f"CP-SAT non-optimal: {status}"
    return int(solver.value(cmax)), elapsed_ms


def _make_cur(n: int, edges: list[tuple[int, int]], rng: random.Random | None = None) -> Curriculum:
    """With `rng` the courses are listed in random order, so that ties tell the heuristics nothing."""
    order = list(range(n))
    if rng is not None:
        rng.shuffle(order)
    prereqs: dict[int, list[str]] = {i: [] for i in range(n)}
    for u, v in edges:
        prereqs[v].append(f"C{u}")
    return Curriculum(
        name="BenchDAG",
        institution="Bench",
        courses=tuple(
            Course(code=f"C{i}", name=f"C{i}", credits=3, prereqs=tuple(prereqs[i]))
            for i in order
        ),
    )


def _random_dag(rng: random.Random, n: int) -> list[tuple[int, int]]:
    """Each pair i < j is an edge with one probability p in [0.10, 0.35]."""
    p = rng.uniform(0.10, 0.35)
    return [(i, j) for i in range(n) for j in range(i + 1, n) if rng.random() < p]


def _sparse_dag(rng: random.Random, n: int) -> list[tuple[int, int]]:
    """About one edge per course, as in real curricula: the limit k matters, not the longest path."""
    p = rng.uniform(0.8, 1.6) * 2 / n
    return [(i, j) for i in range(n) for j in range(i + 1, n) if rng.random() < p]


def _layered_dag(rng: random.Random, n: int) -> list[tuple[int, int]]:
    """Layers of random width; a course depends on one to three courses of the layer before."""
    layers: list[list[int]] = []
    start = 0
    while start < n:
        width = min(n - start, rng.randint(1, 6))
        layers.append(list(range(start, start + width)))
        start += width
    edges: list[tuple[int, int]] = []
    for above, below in zip(layers, layers[1:]):
        for v in below:
            edges.extend((u, v) for u in rng.sample(above, min(len(above), rng.randint(1, 3))))
    return edges


def _planted_dag(rng: random.Random, k: int) -> tuple[int, list[tuple[int, int]]]:
    """A hidden schedule with every semester full, and edges that respect it: OPT = n / k is known."""
    terms = rng.randint(4, 30 // k)
    n = k * terms
    p = rng.uniform(0.15, 0.50)
    return n, [
        (i, j)
        for i in range(n)
        for j in range(i + 1, n)
        if i // k < j // k and rng.random() < (p if j // k - i // k == 1 else 0.03)
    ]


FAMILIES: list[tuple[str, str, int]] = [
    ("random", "Ngẫu nhiên, p = 0,10–0,35", 1000),
    ("sparse", "Thưa, khoảng 1 cạnh mỗi môn", 400),
    ("layered", "Phân tầng", 400),
]


def _summary(name: str, values: list[tuple[int, int, int]]) -> dict[str, object]:
    """values: (k, length found, optimum). The deviation is length / OPT; Graham's bound is 2 - 1/k."""
    ratios = [length / opt for _, length, opt in values]
    optimal = sum(1 for _, length, opt in values if length == opt)
    return {
        "heuristic": name,
        "instances": len(values),
        "optimal": optimal,
        "optimal_pct": round(100.0 * optimal / max(1, len(values)), 2),
        "median_ratio": round(statistics.median(ratios), 4) if ratios else None,
        "mean_ratio": round(statistics.fmean(ratios), 4) if ratios else None,
        "max_ratio": round(max(ratios), 4) if ratios else None,
        "max_extra_semesters": max((length - opt for _, length, opt in values), default=0),
        "graham_violations": sum(1 for k, length, opt in values if length > (2 - 1 / k) * opt + 1e-9),
    }


def run_dag_benchmark(family: str, num_graphs: int, seed: int) -> dict[str, object]:
    rng = random.Random(seed)
    generate = {"random": _random_dag, "sparse": _sparse_dag, "layered": _layered_dag}[family]
    exact_matches = bnb_optimal_count = 0
    bnb_times: list[float] = []
    cpsat_times: list[float] = []
    list_times: list[float] = []
    found: dict[tuple[str, int], list[tuple[int, int, int]]] = {}

    for _ in range(num_graphs):
        n = rng.randint(8, 30)
        edges = generate(rng, n)
        k = rng.choice([2, 3, 4])
        cur = _make_cur(n, edges, rng)
        opt, cp_ms = _solve_cpsat_unit(n, edges, k)
        cpsat_times.append(cp_ms)

        constraints = ScheduleConstraints(max_courses=k, use_parity=False, use_coreqs=False)
        bb = schedule_branch_and_bound(cur, constraints, time_limit_s=1.0)
        bnb_times.append(bb.runtime_ms)
        bnb_optimal_count += bb.status == "optimal"
        exact_matches += bb.total_semesters == opt

        heur = schedule_list_heuristic(cur, constraints)
        list_times.append(heur.runtime_ms)
        cg = schedule_coffman_graham(cur, max_courses=k)
        found.setdefault(("list", k), []).append((k, heur.total_semesters, opt))
        found.setdefault(("coffman_graham", k), []).append((k, cg.total_semesters, opt))

    bnb_med, bnb_iqr = _iqr(bnb_times)
    cp_med, cp_iqr = _iqr(cpsat_times)
    list_med, list_iqr = _iqr(list_times)
    return {
        "family": family,
        "num_graphs": num_graphs,
        "node_range": [8, 30],
        "bnb_matches_cpsat": exact_matches,
        "bnb_match_rate_pct": round(100.0 * exact_matches / num_graphs, 2),
        "bnb_proved_optimal": bnb_optimal_count,
        "bnb_median_ms": round(bnb_med, 3),
        "bnb_iqr_ms": round(bnb_iqr, 3),
        "cpsat_median_ms": round(cp_med, 3),
        "cpsat_iqr_ms": round(cp_iqr, 3),
        "list_median_ms": round(list_med, 3),
        "list_iqr_ms": round(list_iqr, 3),
        "heuristics": _by_k(found),
    }


def _by_k(found: dict[tuple[str, int], list[tuple[int, int, int]]]) -> list[dict[str, object]]:
    return [
        {"k": k, "graham_bound": round(2 - 1 / k, 4), **_summary(name, values)}
        for (name, k), values in sorted(found.items(), key=lambda kv: (kv[0][1], kv[0][0] != "list"))
    ]


def run_planted_benchmark(num_graphs: int, seed: int) -> dict[str, object]:
    """Full semesters leave no slack: the hardest case for a greedy rule. OPT is known without a solver."""
    rng = random.Random(seed)
    found: dict[tuple[str, int], list[tuple[int, int, int]]] = {}
    matches = proved = 0
    times: list[float] = []
    for index in range(num_graphs):
        k = 2 + index % 3
        n, edges = _planted_dag(rng, k)
        opt = n // k
        cur = _make_cur(n, edges, rng)
        constraints = ScheduleConstraints(max_courses=k, use_parity=False, use_coreqs=False)
        bb = schedule_branch_and_bound(cur, constraints, time_limit_s=1.0)
        times.append(bb.runtime_ms)
        matches += bb.total_semesters == opt
        proved += bb.status == "optimal"
        found.setdefault(("list", k), []).append((k, schedule_list_heuristic(cur, constraints).total_semesters, opt))
        found.setdefault(("coffman_graham", k), []).append(
            (k, schedule_coffman_graham(cur, max_courses=k).total_semesters, opt)
        )
    med, iqr = _iqr(times)
    return {
        "family": "planted",
        "num_graphs": num_graphs,
        "bnb_matches_opt": matches,
        "bnb_proved_optimal": proved,
        "bnb_median_ms": round(med, 3),
        "bnb_iqr_ms": round(iqr, 3),
        "heuristics": _by_k(found),
    }


def run_adversarial_benchmark(restarts: int, steps: int, seed: int) -> list[dict[str, object]]:
    """Search for bad cases: change the edges of a planted graph, keep a change that does not shorten the answer."""
    rng = random.Random(seed)
    rows: list[dict[str, object]] = []
    for k in (2, 3, 4):
        constraints = ScheduleConstraints(max_courses=k, use_parity=False, use_coreqs=False)
        for name in ("list", "coffman_graham"):
            worst = (1.0, 0, 0, 0)
            for _ in range(restarts):
                n, start = _planted_dag(rng, k)
                opt = n // k
                allowed = [(i, j) for i in range(n) for j in range(i + 1, n) if i // k < j // k]
                edges = set(start)
                # One fixed order of the courses per restart: the search changes the graph, not the ties.
                order = list(range(n))
                rng.shuffle(order)

                def length(current: set[tuple[int, int]]) -> tuple[int, int]:
                    cur = _make_cur(n, sorted(current))
                    cur = Curriculum(cur.name, cur.institution, tuple(cur.courses[i] for i in order))
                    res = (
                        schedule_list_heuristic(cur, constraints)
                        if name == "list"
                        else schedule_coffman_graham(cur, max_courses=k)
                    )
                    # Later semesters that are not full are closer to spilling into one more.
                    return res.total_semesters, -len(res.semesters[-1]) if res.total_semesters == opt else len(res.semesters[-1])

                best = length(edges)
                for _ in range(steps):
                    changed = edges ^ {rng.choice(allowed) for _ in range(rng.randint(1, 3))}
                    value = length(changed)
                    if value >= best:
                        edges, best = changed, value
                if best[0] / opt > worst[0]:
                    worst = (best[0] / opt, best[0], opt, n)
            rows.append(
                {
                    "k": k,
                    "heuristic": name,
                    "graham_bound": round(2 - 1 / k, 4),
                    "graphs_tried": restarts * (steps + 1),
                    "max_ratio": round(worst[0], 4),
                    "semesters": worst[1],
                    "optimum": worst[2],
                    "courses": worst[3],
                }
            )
    return rows


def run_hu_forest_benchmark(num_forests: int = 200) -> dict[str, object]:
    rng = random.Random(SEED + 1)
    matches = 0
    times_ms: list[float] = []
    for idx in range(num_forests):
        n = rng.randint(10, 30)
        is_intree = idx % 2 == 0
        k = rng.choice([2, 3, 4])
        edges: list[tuple[int, int]] = []
        for i in range(n - 1):
            if rng.random() < 0.8:
                parent = rng.randint(i + 1, n - 1)
                edges.append((i, parent) if is_intree else (parent, i))
        cur = _make_cur(n, edges)
        opt, _ = _solve_cpsat_unit(n, edges, k)
        hu = schedule_hu(cur, max_courses=k)
        times_ms.append(hu.runtime_ms)
        if hu.total_semesters == opt:
            matches += 1
    med, iqr = _iqr(times_ms)
    return {
        "num_forests": num_forests,
        "hu_matches_cpsat": matches,
        "hu_exact_pct": round(100.0 * matches / num_forests, 2),
        "hu_median_ms": round(med, 4),
        "hu_iqr_ms": round(iqr, 4),
    }


def run_wsc_benchmark(num_instances: int = 200) -> dict[str, object]:
    rng = random.Random(SEED + 2)
    ratios: list[float] = []
    bound_violations = 0
    exact_opt = 0
    greedy_times: list[float] = []
    exact_times: list[float] = []
    ilp_times: list[float] = []
    ilp_matches = fractional = greedy_optimal = 0

    for _ in range(num_instances):
        n_skills = rng.randint(8, 16)
        n_courses = rng.randint(12, 24)
        all_skills = [f"s{i}" for i in range(n_skills)]
        courses: list[Course] = []
        for i in range(n_courses):
            cr = rng.randint(2, 5)
            sk = tuple(s for s in all_skills if rng.random() < 0.30)
            courses.append(Course(code=f"E{i}", name=f"E{i}", credits=cr, elective_group="G", skills=sk))
        cur = Curriculum(name="BenchWSC", institution="B", courses=tuple(courses))
        target = set(all_skills)

        g = recommend_electives_greedy(cur, target, electives_only=True)
        e = recommend_electives_exact(cur, target, electives_only=True, time_limit_s=2.0)
        i = recommend_electives_ilp(cur, target, electives_only=True, time_limit_s=2.0)
        ilp_times.append(i.runtime_ms)
        ilp_matches += i.status == "optimal" and i.total_credits == e.total_credits
        fractional += i.lp_bound is not None and i.lp_bound < i.total_credits - 1e-9
        greedy_optimal += g.total_credits == e.total_credits
        greedy_times.append(g.runtime_ms)
        exact_times.append(e.runtime_ms)
        if e.status == "optimal":
            exact_opt += 1
        if e.total_credits > 0:
            r = g.total_credits / e.total_credits
            ratios.append(r)
            max_d = max((len(set(c.skills) & e.covered_skills) for c in cur.courses), default=1)
            if r > _harmonic(max_d) + 1e-9:
                bound_violations += 1

    g_med, g_iqr = _iqr(greedy_times)
    e_med, e_iqr = _iqr(exact_times)
    i_med, i_iqr = _iqr(ilp_times)
    return {
        "num_instances": num_instances,
        "exact_proved_optimal": exact_opt,
        "ilp_matches_exact": ilp_matches,
        "lp_relaxation_below_optimum": fractional,
        "ilp_median_ms": round(i_med, 4),
        "ilp_iqr_ms": round(i_iqr, 4),
        "greedy_optimal": greedy_optimal,
        "greedy_optimal_pct": round(100.0 * greedy_optimal / num_instances, 2),
        "greedy_max_ratio": round(max(ratios), 4) if ratios else 1.0,
        "greedy_median_ratio": round(statistics.median(ratios), 4) if ratios else 1.0,
        "chvatal_bound_violations": bound_violations,
        "greedy_median_ms": round(g_med, 4),
        "greedy_iqr_ms": round(g_iqr, 4),
        "exact_median_ms": round(e_med, 4),
        "exact_iqr_ms": round(e_iqr, 4),
    }


NAMES = {"list": "Danh sách (đường dài nhất)", "coffman_graham": "Coffman–Graham"}


def main() -> None:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    dags = [run_dag_benchmark(family, count, SEED + i) for i, (family, _, count) in enumerate(FAMILIES)]
    planted = run_planted_benchmark(1500, SEED + 10)
    adversarial = run_adversarial_benchmark(restarts=12, steps=400, seed=SEED + 11)
    hu = run_hu_forest_benchmark(200)
    wsc = run_wsc_benchmark(200)

    report = {
        "benchmark": "N2_scheduling_and_setcover",
        "seed": SEED,
        "system": {
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "machine": platform.machine(),
        },
        "dag_families": dags,
        "planted": planted,
        "adversarial": adversarial,
        "hu_forests_200": hu,
        "weighted_set_cover_200": wsc,
    }
    (RESULTS_DIR / "n2_scheduling.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    lines = [
        "# N2: Lập lịch trên đồ thị sinh ngẫu nhiên và phủ kỹ năng",
        "",
        f"Hạt giống cố định `{SEED}`. Mỗi đồ thị có 8–30 môn, k chọn trong {{2, 3, 4}}. Tỉ lệ là số kỳ tìm được / số kỳ tối ưu.",
        "",
        "## Nhánh cận so với giá trị tối ưu",
        "",
        "| Họ đồ thị | Số đồ thị | Đúng tối ưu | Tự chứng minh tối ưu | Nhánh cận, trung vị (IQR) | CP-SAT, trung vị (IQR) |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for (_, label, _), r in zip(FAMILIES, dags):
        lines.append(
            f"| {label} | {r['num_graphs']} | {r['bnb_matches_cpsat']} | {r['bnb_proved_optimal']} | "
            f"{r['bnb_median_ms']} ms ({r['bnb_iqr_ms']}) | {r['cpsat_median_ms']} ms ({r['cpsat_iqr_ms']}) |"
        )
    lines.append(
        f"| Lịch kín cho trước | {planted['num_graphs']} | {planted['bnb_matches_opt']} | {planted['bnb_proved_optimal']} | "
        f"{planted['bnb_median_ms']} ms ({planted['bnb_iqr_ms']}) | – |"
    )
    lines += [
        "",
        "Ba họ đầu lấy giá trị tối ưu từ OR-Tools CP-SAT. Họ \"lịch kín cho trước\" được sinh từ một lịch có mọi kỳ đủ k môn, "
        "nên số kỳ tối ưu là n/k mà không cần bộ giải.",
        "",
        "## Từng heuristic so với tối ưu và cận Graham",
        "",
        "| Họ đồ thị | k | Heuristic | Tối ưu | Tỉ lệ trung bình | Tỉ lệ lớn nhất | Lệch nhiều nhất | Cận 2 − 1/k | Vượt cận |",
        "|---|---:|---|---:|---:|---:|---:|---:|---:|",
    ]
    for label, r in [*((f[1], d) for f, d in zip(FAMILIES, dags)), ("Lịch kín cho trước", planted)]:
        for h in r["heuristics"]:  # type: ignore[attr-defined]
            lines.append(
                f"| {label} | {h['k']} | {NAMES[h['heuristic']]} | {h['optimal']}/{h['instances']} ({h['optimal_pct']}%) | "
                f"{h['mean_ratio']} | {h['max_ratio']} | {h['max_extra_semesters']} kỳ | {h['graham_bound']} | {h['graham_violations']} |"
            )
    lines += [
        "",
        "## Tìm trường hợp xấu",
        "",
        "Từ một đồ thị có lịch kín, đổi dần các cạnh và giữ thay đổi làm heuristic không tốt lên. Đây là trường hợp xấu nhất tìm được, "
        "không phải trường hợp xấu nhất có thể có.",
        "",
        "| k | Heuristic | Đồ thị đã thử | Tìm được / tối ưu | Tỉ lệ | Cận 2 − 1/k |",
        "|---:|---|---:|---:|---:|---:|",
    ]
    for h in adversarial:
        lines.append(
            f"| {h['k']} | {NAMES[str(h['heuristic'])]} | {h['graphs_tried']} | {h['semesters'] or '–'} / {h['optimum'] or '–'} | "
            f"{h['max_ratio']} | {h['graham_bound']} |"
        )
    lines += [
        "",
        "## Thuật toán Hu trên 200 rừng (in-tree và out-tree)",
        "",
        f"Đúng tối ưu {hu['hu_matches_cpsat']}/{hu['num_forests']}, trung vị {hu['hu_median_ms']} ms.",
        "",
        "## Phủ kỹ năng có trọng số, 200 bộ",
        "",
        "| Cách giải | Đúng tối ưu | Trung vị (IQR) |",
        "|---|---:|---:|",
        f"| Tham lam Chvátal | {wsc['greedy_optimal']}/{wsc['num_instances']} ({wsc['greedy_optimal_pct']}%) | {wsc['greedy_median_ms']} ms ({wsc['greedy_iqr_ms']}) |",
        f"| Nhánh cận | {wsc['exact_proved_optimal']}/{wsc['num_instances']} | {wsc['exact_median_ms']} ms ({wsc['exact_iqr_ms']}) |",
        f"| Quy hoạch nguyên (đơn hình + nhánh cận) | {wsc['ilp_matches_exact']}/{wsc['num_instances']} | {wsc['ilp_median_ms']} ms ({wsc['ilp_iqr_ms']}) |",
        "",
        f"Tham lam / tối ưu: trung vị {wsc['greedy_median_ratio']}, lớn nhất {wsc['greedy_max_ratio']}; vượt cận H(d): {wsc['chvatal_bound_violations']} lần. "
        f"Ở {wsc['lp_relaxation_below_optimum']} bộ, nới lỏng tuyến tính thấp hơn nghiệm nguyên, nên cần rẽ nhánh hoặc làm tròn lên.",
    ]
    md = re.sub(r"(?<=\d)\.(?=\d)", ",", "\n".join(lines) + "\n")  # Vietnamese decimal comma
    (RESULTS_DIR / "n2_scheduling.md").write_text(md, encoding="utf-8")
    print(md)


if __name__ == "__main__":
    main()
