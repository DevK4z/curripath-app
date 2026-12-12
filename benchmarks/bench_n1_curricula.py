from __future__ import annotations

import csv
import json
import platform
import sys
from dataclasses import replace
from pathlib import Path

from curripath_core import (
    Curriculum,
    ScheduleConstraints,
    analyze_failure_impact,
    compute_hasse_layers,
    load_curriculum_csv,
    recommend_electives_greedy,
    recommend_electives_ilp,
    schedule_branch_and_bound,
    schedule_list_heuristic,
    schedule_unbounded,
)

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
RESULTS_DIR = ROOT / "benchmarks" / "results"

# id, label, institution, credits printed in the document, skills for F4
CURRICULA = [
    ("vju_cse", "VJU — BCSE", "Trường ĐH Việt Nhật – ĐHQGHN", 152, ["deep_learning", "cloud", "iot"]),
    ("vju_emjm", "VJU — MJM", "Trường ĐH Việt Nhật – ĐHQGHN", 166, ["computer_vision", "embedded", "simulation"]),
    ("uet_cs", "UET — CS", "Trường ĐH Công nghệ – ĐHQGHN", 136, ["deep_learning", "nlp", "cloud"]),
    ("hust_it1", "HUST — IT1", "ĐH Bách khoa Hà Nội", 136, ["big_data", "cloud", "mobile"]),
]
LIMITS = [(6, 18), (7, 22), (8, 24)]
TIME_LIMIT_S = 10.0


def _document_only(cur: Curriculum, path: Path) -> Curriculum:
    """The same curriculum without what we derived: added conditions and odd/even terms."""
    with path.open(encoding="utf-8", newline="") as f:
        derived = {r["code"]: set((r.get("derived_prereqs") or "").split(";")) for r in csv.DictReader(f)}
    return replace(
        cur,
        courses=tuple(
            replace(c, parity="any", prereqs=tuple(p for p in c.prereqs if p not in derived[c.code]))
            for c in cur.courses
        ),
    )


def _solve(cur: Curriculum, k: int, credits: int) -> dict[str, object]:
    constraints = ScheduleConstraints(max_courses=k, max_credits=credits, start_term_parity="odd")
    heur = schedule_list_heuristic(cur, constraints)
    best = schedule_branch_and_bound(cur, constraints, time_limit_s=TIME_LIMIT_S)
    return {
        "max_courses": k,
        "max_credits": credits,
        "list_semesters": heur.total_semesters,
        "list_runtime_ms": round(heur.runtime_ms, 3),
        "bnb_semesters": best.total_semesters,
        "bnb_status": best.status,
        "bnb_lb": best.lb,
        "bnb_ub": best.ub,
        "bnb_gap": round(best.gap, 4) if best.gap is not None else None,
        "bnb_runtime_ms": round(best.runtime_ms, 3),
    }


def main() -> None:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    rows: list[dict[str, object]] = []

    for cid, label, inst, total_credits, skills in CURRICULA:
        path = DATA_DIR / f"{cid}.csv"
        cur = load_curriculum_csv(path.read_bytes(), name=label, institution=inst)
        plain = _document_only(cur, path)
        layout = compute_hasse_layers(cur)

        constraints = ScheduleConstraints(max_courses=7, max_credits=22, start_term_parity="odd")
        baseline = schedule_branch_and_bound(cur, constraints, time_limit_s=TIME_LIMIT_S)
        # F5: fail each course of the shortest plan in turn.
        delays = {
            code: analyze_failure_impact(
                cur, baseline, [code], constraints, algorithm="branch_and_bound", time_limit_s=1.0
            ).delay_semesters
            for semester in baseline.semesters
            for code in semester
        }
        greedy = recommend_electives_greedy(cur, set(skills), electives_only=True)
        exact = recommend_electives_ilp(cur, set(skills), electives_only=True)

        rows.append(
            {
                "id": cid,
                "label": label,
                "institution": inst,
                "courses": len(cur.courses),
                "program_credits": total_credits,
                "raw_edges": sum(len(c.prereqs) for c in cur.courses),
                "document_edges": sum(len(c.prereqs) for c in plain.courses),
                "hasse_edges": len(layout.hasse_edges),
                "hasse_layers": max(layout.layers.values()) + 1,
                "official_semesters": max((c.recommended_term or 0) for c in cur.courses),
                "unbounded_dp_semesters": schedule_unbounded(cur).total_semesters,
                "schedules": [_solve(cur, k, credits) for k, credits in LIMITS],
                "schedules_document_only": [_solve(plain, k, credits) for k, credits in LIMITS],
                "wsc_skills": skills,
                "wsc_greedy_credits": greedy.total_credits,
                "wsc_exact_credits": exact.total_credits,
                "failure_delay_semesters": delays,
            }
        )

    report = {
        "benchmark": "N1_real_curricula",
        "system": {
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "machine": platform.machine(),
        },
        "curricula": rows,
    }
    (RESULTS_DIR / "n1_curricula.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    def cell(result: dict[str, object]) -> str:
        proof = "tối ưu" if result["bnb_status"] == "optimal" else f"LB {result['bnb_lb']}"
        return f"{result['bnb_semesters']} ({proof}; list {result['list_semesters']})"

    heads = " | ".join(f"{k} môn / {credits} TC" for k, credits in LIMITS)
    lines = [
        "# N1: Đánh giá trên 4 chương trình đào tạo đại học thực tế",
        "",
        "Nguồn và cách mô hình hóa từng chương trình: `data/SOURCES.md`. \"Kỳ chuẩn\" là thời gian đào tạo của chương trình.",
        "",
        "## Đồ thị",
        "",
        "| CTĐT | Tín chỉ | Môn trong CSV | Cạnh (tài liệu + suy ra) | Cạnh Hasse | Số tầng | Trượt một môn thì trễ (F5) |",
        "|---|---:|---:|---:|---:|---:|---|",
    ]
    for r in rows:
        delays = r["failure_delay_semesters"]
        assert isinstance(delays, dict)
        late = sum(1 for d in delays.values() if d > 0)
        added = int(str(r["raw_edges"])) - int(str(r["document_edges"]))
        lines.append(
            f"| {r['label']} | {r['program_credits']} | {r['courses']} | {r['document_edges']} + {added} | {r['hasse_edges']} | "
            f"{r['hasse_layers']} | {late}/{len(delays)} môn, nhiều nhất {max(delays.values())} kỳ |"
        )
    lines += [
        "",
        "F5: lấy lịch ngắn nhất với 7 môn / 22 TC, cho trượt lần lượt từng môn rồi xếp lại các kỳ sau.",
    ]
    for title, key in (
        ("Số kỳ tối thiểu, dữ liệu đầy đủ", "schedules"),
        ("Số kỳ tối thiểu, chỉ dùng điều kiện ghi trong tài liệu (bỏ điều kiện suy ra và kỳ lẻ/chẵn)", "schedules_document_only"),
    ):
        lines += [
            "",
            f"## {title}",
            "",
            f"| CTĐT | Kỳ chuẩn | Không giới hạn | {heads} |",
            "|---|---:|---:|---:|---:|---:|",
        ]
        for r in rows:
            cells = " | ".join(cell(s) for s in r[key])  # type: ignore[attr-defined]
            lines.append(f"| {r['label']} | {r['official_semesters']} | {r['unbounded_dp_semesters'] if key == 'schedules' else '–'} | {cells} |")
    md = "\n".join(lines) + "\n"
    (RESULTS_DIR / "n1_curricula.md").write_text(md, encoding="utf-8")
    print(md)


if __name__ == "__main__":
    main()
