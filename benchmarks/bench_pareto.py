from __future__ import annotations

import json
import os
import platform
import random
import statistics
import sys
from pathlib import Path

from ortools.sat.python import cp_model

from curripath_core import (
    Course,
    Curriculum,
    ParetoPoint,
    ScheduleConstraints,
    load_curriculum_csv,
    pareto_semesters_balance,
)

ROOT = Path(__file__).resolve().parents[1]
RESULTS_DIR = ROOT / "benchmarks" / "results"
CURRICULA = [("vju_cse", "VJU — BCSE"), ("vju_emjm", "VJU — MJM"), ("uet_cs", "UET — CS"), ("hust_it1", "HUST — IT1")]
LIMITS = [(6, 18), (7, 22), (8, 24)]
SEED = 20261212
RANDOM_CASES = 200
CPSAT_LIMIT_S = 60.0


def _least_square_sum(cur: Curriculum, c: ScheduleConstraints, point: ParetoPoint) -> tuple[int, bool]:
    """CP-SAT: smallest sum of squared loads for the same courses and number of semesters, and if proven."""
    cmap = cur.course_map()
    codes = [code for sem in point.schedule.semesters for code in sem]
    chosen, horizon = set(codes), point.schedule.total_semesters
    model = cp_model.CpModel()
    x = {(code, t): model.new_bool_var(f"{code}_{t}") for code in codes for t in range(1, horizon + 1)}
    term = {code: sum(t * x[code, t] for t in range(1, horizon + 1)) for code in codes}
    for code in codes:
        model.add_exactly_one(x[code, t] for t in range(1, horizon + 1))
        for t in range(1, horizon + 1):
            parity = c.start_term_parity if t % 2 else ("even" if c.start_term_parity == "odd" else "odd")
            if cmap[code].parity not in ("any", parity):
                model.add(x[code, t] == 0)
        for p in cmap[code].prereqs:
            if p in chosen:
                model.add(term[p] + 1 <= term[code])
        for q in cmap[code].coreqs:
            if q in chosen:
                model.add(term[q] <= term[code])
    total = sum(cmap[code].credits for code in codes)
    squares = []
    for t in range(1, horizon + 1):
        load = model.new_int_var(0, c.max_credits or total, f"load_{t}")
        model.add(load == sum(cmap[code].credits * x[code, t] for code in codes))
        if c.max_courses is not None:
            model.add(sum(x[code, t] for code in codes) <= c.max_courses)
        square = model.new_int_var(0, (c.max_credits or total) ** 2, f"square_{t}")
        model.add_multiplication_equality(square, [load, load])
        squares.append(square)
    model.add(sum(x[code, horizon] for code in codes) >= 1)
    for code in codes:
        for t in range(1, horizon + 1):
            model.add_hint(x[code, t], code in point.schedule.semesters[t - 1])
    model.minimize(sum(squares))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = CPSAT_LIMIT_S
    status = solver.solve(model)
    assert status in (cp_model.OPTIMAL, cp_model.FEASIBLE)
    return round(solver.objective_value), status == cp_model.OPTIMAL


def _square_sum(point: ParetoPoint) -> int:
    return sum(w * w for w in point.term_credits)


def _random_case(rng: random.Random) -> tuple[Curriculum, ScheduleConstraints]:
    n = rng.randint(8, 14)
    courses = tuple(
        Course(
            code=f"C{v}",
            name=f"C{v}",
            credits=rng.randint(1, 5),
            prereqs=tuple(f"C{u}" for u in range(v) if rng.random() < 0.15),
            parity=rng.choice(("any", "any", "any", "odd", "even")),
        )
        for v in range(n)
    )
    limits = ScheduleConstraints(max_courses=rng.randint(3, 5), max_credits=rng.randint(9, 14))
    return Curriculum("random", "T", courses), limits


def main() -> None:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    rows: list[dict[str, object]] = []
    for cid, label in CURRICULA:
        cur = load_curriculum_csv((ROOT / "data" / f"{cid}.csv").read_bytes(), name=label)
        for k, credits in LIMITS:
            c = ScheduleConstraints(max_courses=k, max_credits=credits)
            res = pareto_semesters_balance(cur, c)
            points = []
            for i, p in enumerate(res.points):
                entry: dict[str, object] = {
                    "semesters": p.schedule.total_semesters,
                    "levelled": i > 0,
                    "std_dev": round(p.std_dev, 4),
                    "credit_range": p.credit_range,
                    "term_credits": list(p.term_credits),
                    "on_front": p in res.front,
                    "reaches_lower_bound": p.balance_proven,
                }
                if i > 0 and not p.balance_proven:
                    least, proven = _least_square_sum(cur, c, p)
                    entry["cpsat"] = {
                        "std_dev": round(max(0.0, least / len(p.term_credits) - statistics.mean(p.term_credits) ** 2) ** 0.5, 4),
                        "optimal": proven,
                        "same": least == _square_sum(p),
                    }
                points.append(entry)
            rows.append(
                {
                    "id": cid,
                    "label": label,
                    "max_courses": k,
                    "max_credits": credits,
                    "runtime_ms": round(res.runtime_ms, 1),
                    "points": points,
                }
            )

    rng = random.Random(SEED)
    checked = proven_by_bound = optimal = 0
    worst = 0.0
    while checked < RANDOM_CASES:
        cur, c = _random_case(rng)
        res = pareto_semesters_balance(cur, c, extra_semesters=1)
        levelled = [p for p in res.points if p.schedule.algorithm == "pareto_balance"]
        if not levelled:
            continue
        point = levelled[-1]
        least, proven = _least_square_sum(cur, c, point)
        assert proven
        checked += 1
        proven_by_bound += point.balance_proven
        optimal += least == _square_sum(point)
        mean = statistics.mean(point.term_credits)
        worst = max(worst, point.std_dev - max(0.0, least / len(point.term_credits) - mean**2) ** 0.5)

    report = {
        "benchmark": "pareto_semesters_balance",
        "system": {
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "machine": platform.machine(),
            "cpu_count": os.cpu_count(),
        },
        "curricula": rows,
        "random": {
            "seed": SEED,
            "cases": checked,
            "optimal": optimal,
            "reaches_lower_bound": proven_by_bound,
            "largest_excess_std_dev": round(worst, 4),
        },
    }
    (RESULTS_DIR / "pareto.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    lines = [
        "# Biên Pareto: số kỳ và độ lệch chuẩn tín chỉ mỗi kỳ",
        "",
        "Mỗi ô là (số kỳ; σ). \"Lịch ngắn nhất\" là kết quả của nhánh cận trước khi san đều. "
        "Mọi điểm của một dòng dùng cùng tập môn.",
        "",
        "## Bốn chương trình",
        "",
        "| CTĐT | Môn / TC | Lịch ngắn nhất | Biên Pareto | Bị trội | Thời gian (s) |",
        "|---|---|---|---|---|---:|",
    ]

    def cell(p: dict[str, object]) -> str:
        std = f"{p['std_dev']:.3f}".replace(".", ",")
        mark = "" if p["reaches_lower_bound"] else "*" if p.get("cpsat", {}).get("optimal") and p["cpsat"]["same"] else "†"  # type: ignore[attr-defined, index]
        return f"({p['semesters']}; {std}{mark if p['levelled'] else ''})"

    for r in rows:
        pts: list[dict[str, object]] = r["points"]  # type: ignore[assignment]
        front = " ".join(cell(p) for p in pts if p["on_front"])
        beaten = " ".join(cell(p) for p in pts[1:] if not p["on_front"]) or "–"
        seconds = f"{float(str(r['runtime_ms'])) / 1000:.2f}".replace(".", ",")
        lines.append(
            f"| {r['label']} | {r['max_courses']} / {r['max_credits']} | {cell(pts[0])} | {front} | {beaten} | {seconds} |"
        )
    lines += [
        "",
        "Không có dấu: σ chạm cận dưới nên là nhỏ nhất. `*`: không chạm cận nhưng CP-SAT chứng minh là nhỏ nhất. "
        "`†`: chưa chứng minh được hoặc CP-SAT tìm được lịch đều hơn (xem `pareto.json`).",
        "",
        "## Bài ngẫu nhiên",
        "",
        "| Số bài | σ nhỏ nhất (so với CP-SAT) | Chạm cận dưới | σ vượt nhiều nhất |",
        "|---:|---:|---:|---:|",
        f"| {checked} | {optimal} | {proven_by_bound} | {f'{worst:.3f}'.replace('.', ',')} |",
        "",
        f"8–14 môn, 1–5 tín chỉ, có tiên quyết và kỳ lẻ/chẵn, seed {SEED}; mỗi bài lấy lịch dài nhất tìm được "
        "(số kỳ tối thiểu, hoặc thêm một kỳ).",
    ]
    md = "\n".join(lines) + "\n"
    (RESULTS_DIR / "pareto.md").write_text(md, encoding="utf-8")
    print(md)


if __name__ == "__main__":
    main()
