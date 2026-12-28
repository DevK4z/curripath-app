"""M3 + R8: thời gian chạy ở nhiều cỡ dữ liệu, đối chiếu với độ phức tạp lý thuyết."""
from __future__ import annotations

import gc
import json
import math
import os
import platform
import random
import statistics
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from curripath_core import Course, Curriculum, schedule_hu
from curripath_core.graph import (
    dag_reduction_bitset,
    topo_sort_dfs,
    topo_sort_kahn,
    warshall_bitset,
    warshall_matrix,
)

ROOT = Path(__file__).resolve().parents[1]
RESULTS_DIR = ROOT / "benchmarks" / "results"
SEED = 20261212
ROUNDS = 11
DEGREE = 5  # m = 5n, cùng mật độ với N3
HU_K = 5

Edges = list[tuple[int, int]]


def _random_dag(n: int) -> Edges:
    """DAG ngẫu nhiên có đúng 5n cạnh u < v, chọn đều."""
    rng = random.Random(SEED + n)
    edges: set[tuple[int, int]] = set()
    while len(edges) < DEGREE * n:
        u, v = rng.randrange(n), rng.randrange(n)
        if u != v:
            edges.add((min(u, v), max(u, v)))
    return sorted(edges)


def _strongly_connected(n: int) -> Edges:
    """Chu trình qua mọi đỉnh cộng cạnh ngẫu nhiên, tổng 5n cạnh: bao đóng đầy, vòng trong luôn chạy."""
    rng = random.Random(SEED + n)
    edges = {(i, (i + 1) % n) for i in range(n)}
    while len(edges) < DEGREE * n:
        u, v = rng.randrange(n), rng.randrange(n)
        if u != v:
            edges.add((u, v))
    return sorted(edges)


def _topo_case(sort: Callable[[list[str], list[tuple[str, str]]], list[str]]) -> Callable[[int], Callable[[], object]]:
    def make(n: int) -> Callable[[], object]:
        nodes = [f"C{i}" for i in range(n)]
        edges = [(nodes[u], nodes[v]) for u, v in _random_dag(n)]
        return lambda: sort(nodes, edges)

    return make


def _reduction_case(n: int) -> Callable[[], object]:
    edges = _random_dag(n)
    return lambda: dag_reduction_bitset(n, edges)


def _warshall_case(run: Callable[[int, Edges], object]) -> Callable[[int], Callable[[], object]]:
    def make(n: int) -> Callable[[], object]:
        edges = _strongly_connected(n)
        return lambda: run(n, edges)

    return make


def _hu_case(n: int) -> Callable[[], object]:
    """n - 1 môn cùng là tiên quyết của một môn: danh sách sẵn sàng dài nhất có thể."""
    leaves = tuple(Course(code=f"C{i}", name=f"C{i}", credits=3, prereqs=()) for i in range(n - 1))
    root = Course(code="ROOT", name="ROOT", credits=3, prereqs=tuple(c.code for c in leaves))
    curriculum = Curriculum(name="Star", institution="Bench", courses=(*leaves, root))
    return lambda: schedule_hu(curriculum, HU_K)


@dataclass(frozen=True)
class Case:
    key: str
    label: str
    bound: str
    exponent: str  # số mũ của n trong cận khi m = 5n
    sizes: tuple[int, ...]
    make: Callable[[int], Callable[[], object]]
    # (p, q): thời gian theo lý thuyết là a·n^p (vòng lặp Python) + b·n^q (phép OR trên n bit)
    two_terms: tuple[int, int] | None = None


CASES = (
    Case("kahn", "Kahn", "O(n+m)", "1", (1000, 2000, 4000, 8000, 16000, 32000),
         _topo_case(topo_sort_kahn)),
    Case("dfs", "DFS", "O(n+m)", "1", (1000, 2000, 4000, 8000, 16000, 32000),
         _topo_case(topo_sort_dfs)),
    Case("reduction", "Rút gọn bitset", "O((n+m)n/ω + m log n)", "1 → 2", (1250, 2500, 5000, 10000, 20000, 40000),
         _reduction_case, (1, 2)),
    Case("hu", "Hu (k = 5)", "O((n²/k+n) log n + m)", "2 (và log n)", (500, 1000, 2000, 4000, 8000, 16000),
         _hu_case),
    Case("warshall_bitset", "Warshall bitset", "O(n³/ω)", "2 → 3", (125, 250, 500, 1000, 2000, 4000),
         _warshall_case(warshall_bitset), (2, 3)),
    Case("warshall_matrix", "Warshall ma trận", "O(n³)", "3", (25, 50, 100, 200, 400),
         _warshall_case(warshall_matrix)),
)


def _iqr(values: list[float]) -> float:
    qs = statistics.quantiles(values, n=4)
    return qs[2] - qs[0]


def _slope(xs: list[float], ys: list[float]) -> float:
    """Độ dốc bình phương tối thiểu của log y theo log x."""
    return statistics.linear_regression([math.log(x) for x in xs], [math.log(y) for y in ys]).slope


def _fit_two_terms(ns: list[float], ts: list[float], powers: tuple[int, int]) -> dict[str, float]:
    """Bình phương tối thiểu trên sai số tương đối cho t = a·n^p + b·n^q."""
    p, q = powers
    x = [n**p / t for n, t in zip(ns, ts)]
    y = [n**q / t for n, t in zip(ns, ts)]
    xx, yy = sum(v * v for v in x), sum(v * v for v in y)
    xy, sx, sy = sum(u * v for u, v in zip(x, y)), sum(x), sum(y)
    det = xx * yy - xy * xy
    a, b = (sx * yy - sy * xy) / det, (sy * xx - sx * xy) / det
    assert a > 0 and b > 0, "Mô hình hai số hạng không khớp"
    return {"p": p, "q": q, "a_ms": a, "b_ms": b, "crossover_n": round((a / b) ** (1 / (q - p))),
            "max_relative_error": round(max(abs(a * u + b * v - 1) for u, v in zip(x, y)), 4)}


def _measure(case: Case) -> list[dict[str, float]]:
    """Đo xen kẽ các cỡ trong từng vòng để nhiễu theo thời gian không dồn vào một cỡ."""
    runs = {n: case.make(n) for n in case.sizes}
    times: dict[int, list[float]] = {n: [] for n in case.sizes}
    for round_no in range(ROUNDS + 1):
        for n, run in runs.items():
            gc.collect()
            gc.disable()
            t0 = time.perf_counter()
            result = run()
            elapsed = time.perf_counter() - t0
            gc.enable()
            del result
            if round_no:  # vòng đầu chỉ để làm nóng
                times[n].append(elapsed)
    return [
        {"n": n, "median_ms": statistics.median(ts) * 1000, "iqr_ms": _iqr(ts) * 1000}
        for n, ts in times.items()
    ]


def _vi(x: float, digits: int) -> str:
    return f"{x:.{digits}f}".replace(".", ",")


def _ms(x: float) -> str:
    return _vi(x, 3 if x < 1 else 2 if x < 100 else 0)


def main() -> None:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    out = []
    for case in CASES:
        points = _measure(case)
        ns = [p["n"] for p in points]
        ts = [p["median_ms"] for p in points]
        out.append({
            "key": case.key, "label": case.label, "bound": case.bound, "expected_exponent": case.exponent,
            "points": [{k: round(v, 5) for k, v in p.items()} for p in points],
            "slope_all": round(_slope(ns, ts), 3),
            "slope_first3": round(_slope(ns[:3], ts[:3]), 3),
            "slope_last3": round(_slope(ns[-3:], ts[-3:]), 3),
            "two_term_fit": _fit_two_terms(ns, ts, case.two_terms) if case.two_terms else None,
        })
        print(case.key, [(p["n"], _ms(p["median_ms"]), _ms(p["iqr_ms"])) for p in points], out[-1]["slope_first3"],
              out[-1]["slope_last3"], out[-1]["slope_all"], out[-1]["two_term_fit"], flush=True)

    system = {"python": sys.version.split()[0], "platform": platform.platform(),
              "machine": platform.machine(), "cpu_count": os.cpu_count()}
    (RESULTS_DIR / "scaling.json").write_text(json.dumps(
        {"benchmark": "M3_scaling", "seed": SEED, "rounds": ROUNDS, "edges_per_node": DEGREE, "hu_k": HU_K,
         "system": system, "algorithms": out}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    lines = [
        "# Thời gian chạy theo cỡ dữ liệu (M3, R8)", "",
        f"- **Cấu hình máy:** `{system['platform']}` ({system['cpu_count']} CPU, Python {system['python']})",
        f"- **Seed:** `{SEED}` · trung vị (IQR) của {ROUNDS} vòng, đo xen kẽ các cỡ, tắt bộ gom rác khi đo · m = {DEGREE}n",
        "- Số mũ là độ dốc của log(thời gian) theo log(n) trên ba cỡ nhỏ nhất và ba cỡ lớn nhất.", "",
        "## Số mũ đo được", "",
        "| Thuật toán | Cận | n | Thời gian nhỏ nhất → lớn nhất (ms) | Số mũ lý thuyết | Ba cỡ đầu | Ba cỡ cuối |",
        "|---|---|---|---|---|---:|---:|",
    ]
    for a in out:
        p = a["points"]
        lines.append(f"| {a['label']} | {a['bound']} | {p[0]['n']}–{p[-1]['n']} | {_ms(p[0]['median_ms'])} → {_ms(p[-1]['median_ms'])} "
                     f"| {a['expected_exponent']} | {_vi(a['slope_first3'], 2)} | {_vi(a['slope_last3'], 2)} |")
    lines += ["", "## Mô hình hai số hạng t = a·n^p + b·n^q", "",
              "| Thuật toán | p | q | Hai số hạng bằng nhau tại n | Sai số tương đối lớn nhất |", "|---|---:|---:|---:|---:|"]
    lines += [f"| {a['label']} | {f['p']} | {f['q']} | {f['crossover_n']} | {_vi(f['max_relative_error'] * 100, 1)}% |"
              for a in out if (f := a["two_term_fit"])]
    lines += ["", "## Từng cỡ", "", "| Thuật toán | n | Trung vị (ms) | IQR (ms) |", "|---|---:|---:|---:|"]
    lines += [f"| {a['label']} | {p['n']} | {_ms(p['median_ms'])} | {_ms(p['iqr_ms'])} |" for a in out for p in a["points"]]
    (RESULTS_DIR / "scaling.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
