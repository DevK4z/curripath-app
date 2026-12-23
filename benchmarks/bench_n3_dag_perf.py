from __future__ import annotations

import cProfile
import io
import json
import os
import platform
import pstats
import random
import statistics
import sys
import time
from pathlib import Path

import networkx as nx

from curripath_core.graph import dag_reduction_bitset

ROOT = Path(__file__).resolve().parents[1]
RESULTS_DIR = ROOT / "benchmarks" / "results"
SEED = 20261212
NUM_NODES = 5000
NUM_EDGES = 25000


def _iqr(values: list[float]) -> tuple[float, float]:
    s = sorted(values)
    med = statistics.median(s)
    if len(s) < 4:
        return med, s[-1] - s[0]
    qs = statistics.quantiles(s, n=4)
    return med, qs[2] - qs[0]


def _generate_large_dag(n: int, m: int, seed: int) -> list[tuple[int, int]]:
    rng = random.Random(seed)
    edges_set: set[tuple[int, int]] = set()
    # Realistic curriculum-like layered DAG (avg out-degree 5, acyclic u < v)
    while len(edges_set) < m:
        u = rng.randint(0, n - 2)
        # Span biased toward nearby layers plus occasional long-range edges
        span = rng.randint(1, min(600, n - 1 - u)) if rng.random() < 0.8 else rng.randint(1, n - 1 - u)
        v = u + span
        edges_set.add((u, v))
    return sorted(edges_set)


def _naive_set_dag_reduction(n: int, edges: list[tuple[int, int]]) -> tuple[list[tuple[int, int]], list[set[int]]]:
    """Unoptimized baseline using Python sets (for R8 cProfile before-vs-after comparison)."""
    adj: list[list[int]] = [[] for _ in range(n)]
    for u, v in edges:
        adj[u].append(v)
    reach: list[set[int]] = [set() for _ in range(n)]
    hasse: list[tuple[int, int]] = []
    for u in range(n - 1, -1, -1):
        indirect: set[int] = set()
        for v in adj[u]:
            indirect |= reach[v]
        r_u = set(adj[u]) | indirect
        reach[u] = r_u
        for v in adj[u]:
            if v not in indirect:
                hasse.append((u, v))
    return hasse, reach


def _profile_summary(fn: object, *args: object) -> str:
    prof = cProfile.Profile()
    prof.enable()
    fn(*args)  # type: ignore[operator]
    prof.disable()
    buf = io.StringIO()
    stats = pstats.Stats(prof, stream=buf).strip_dirs().sort_stats("cumulative")
    stats.print_stats(8)
    return buf.getvalue()


def main() -> None:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    edges = _generate_large_dag(NUM_NODES, NUM_EDGES, SEED)

    # 1. Bitset DAG closure + Hasse reduction (5 repeated runs -> median & IQR)
    bitset_times: list[float] = []
    hasse_count = 0
    for _ in range(5):
        t0 = time.perf_counter()
        hasse_edges, _reach = dag_reduction_bitset(NUM_NODES, edges)
        bitset_times.append(time.perf_counter() - t0)
        hasse_count = len(hasse_edges)

    # 2. NetworkX reference oracle (transitive_closure_dag + transitive_reduction, 3 runs)
    g_nx = nx.DiGraph()
    g_nx.add_nodes_from(range(NUM_NODES))
    g_nx.add_edges_from(edges)

    nx_times: list[float] = []
    nx_hasse_count = 0
    for _ in range(3):
        t0 = time.perf_counter()
        _tc = nx.transitive_closure_dag(g_nx)
        tr = nx.transitive_reduction(g_nx)
        nx_times.append(time.perf_counter() - t0)
        nx_hasse_count = tr.number_of_edges()

    assert hasse_count == nx_hasse_count, f"Hasse mismatch: {hasse_count} vs {nx_hasse_count}"

    # 3. R8 cProfile before (naive Python set-based) vs after (bitset) on same 5,000-node DAG
    #    (5 repeated runs -> median & IQR, like the bitset version)
    naive_times: list[float] = []
    for _ in range(5):
        t0 = time.perf_counter()
        naive_hasse, _naive_reach = _naive_set_dag_reduction(NUM_NODES, edges)
        naive_times.append(time.perf_counter() - t0)
        assert len(naive_hasse) == hasse_count

    prof_before = _profile_summary(_naive_set_dag_reduction, NUM_NODES, edges)
    prof_after = _profile_summary(dag_reduction_bitset, NUM_NODES, edges)

    bs_med, bs_iqr = _iqr(bitset_times)
    nx_med, nx_iqr = _iqr(nx_times)
    naive_med, naive_iqr = _iqr(naive_times)
    speedup_vs_nx = nx_med / bs_med
    speedup_vs_naive = naive_med / bs_med

    assert bs_med < 60.0, f"N3 threshold violated: {bs_med:.3f}s >= 60s"
    assert speedup_vs_nx >= 10.0, f"N3 speedup threshold violated: {speedup_vs_nx:.2f}x < 10x"

    report = {
        "benchmark": "N3_R8_dag_5000_25000",
        "seed": SEED,
        "nodes": NUM_NODES,
        "edges": NUM_EDGES,
        "hasse_edges": hasse_count,
        "system": {
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "machine": platform.machine(),
            "cpu_count": os.cpu_count(),
        },
        "bitset_runs_s": [round(x, 5) for x in bitset_times],
        "bitset_median_s": round(bs_med, 5),
        "bitset_iqr_s": round(bs_iqr, 5),
        "networkx_runs_s": [round(x, 5) for x in nx_times],
        "networkx_median_s": round(nx_med, 5),
        "networkx_iqr_s": round(nx_iqr, 5),
        "naive_set_runs_s": [round(x, 5) for x in naive_times],
        "naive_set_median_s": round(naive_med, 5),
        "naive_set_iqr_s": round(naive_iqr, 5),
        "speedup_vs_networkx": round(speedup_vs_nx, 2),
        "speedup_vs_naive_set": round(speedup_vs_naive, 2),
        "cprofile_before_naive_set": prof_before,
        "cprofile_after_bitset": prof_after,
    }
    (RESULTS_DIR / "n3_dag_perf.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    md = (
        "# N3 & R8: Hiệu năng Bao đóng bắc cầu + Rút gọn Hasse trên DAG 5.000 đỉnh / 25.000 cạnh\n\n"
        f"- **Cấu hình máy:** `{platform.platform()}` (`{platform.machine()}`, {os.cpu_count()} CPU, Python {sys.version.split()[0]})\n"
        f"- **Seed cố định:** `{SEED}` · Số cạnh Hasse tối giản (khớp 100% NetworkX): **{hasse_count:,}** / {NUM_EDGES:,}\n\n"
        "| Cài đặt | Median (s) | IQR (s) | Tăng tốc so với Bitset |\n"
        "|---|---:|---:|---:|\n"
        f"| **CurriPath Reverse-Topo Bitset (`dag_reduction_bitset`)** | **{bs_med:.4f} s** | {bs_iqr:.4f} s | **1.00× (mục tiêu < 60s: ĐẠT)** |\n"
        f"| Baseline Python `set` (trước tối ưu R8) | {naive_med:.4f} s | {naive_iqr:.4f} s | **{speedup_vs_naive:.1f}× chậm hơn** |\n"
        f"| NetworkX (`transitive_closure_dag` + `transitive_reduction`) | {nx_med:.4f} s | {nx_iqr:.4f} s | **{speedup_vs_nx:.1f}× chậm hơn (mục tiêu ≥ 10×: ĐẠT)** |\n"
    )
    (RESULTS_DIR / "n3_dag_perf.md").write_text(md, encoding="utf-8")
    print(md)


if __name__ == "__main__":
    main()
