#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PYTHON="${PYTHON:-$ROOT_DIR/.venv/bin/python}"

echo "=== Running N1: 4 Real University Curricula ==="
"$PYTHON" "$ROOT_DIR/benchmarks/bench_n1_curricula.py"

echo "=== Running N2: 1,000 Random DAGs + 200 Forests + 200 WSC ==="
"$PYTHON" "$ROOT_DIR/benchmarks/bench_n2_scheduling.py"

echo "=== Running N3 + R8: 5,000-node / 25,000-edge DAG Performance ==="
"$PYTHON" "$ROOT_DIR/benchmarks/bench_n3_dag_perf.py"

echo "=== Running scaling: measured growth against the M3 bounds ==="
"$PYTHON" "$ROOT_DIR/benchmarks/bench_scaling.py"

echo "=== Running Pareto: semesters against credit spread ==="
"$PYTHON" "$ROOT_DIR/benchmarks/bench_pareto.py"

echo "All benchmarks completed cleanly. Results written to benchmarks/results/."
