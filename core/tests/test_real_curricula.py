from __future__ import annotations

import csv
from pathlib import Path

import pytest

from curripath_core.graph import compute_hasse_layers, find_mixed_cycle
from curripath_core.io import load_curriculum_csv, validate_curriculum
from curripath_core.models import Curriculum, ScheduleConstraints
from curripath_core.scheduling import schedule_branch_and_bound, schedule_list_heuristic, schedule_unbounded

DATA_DIR = Path(__file__).resolve().parents[2] / "data"

# file, institution, credits printed in the official document: total, and per elective group
OFFICIAL = [
    ("vju_cse.csv", "VJU", 152, {"LINH_VUC": 4, "THE_KY_21": 4, "NGOAI_NGU_CN": 2, "CHUYEN_SAU": 21}),
    ("vju_emjm.csv", "VJU", 166, {"LINH_VUC": 6, "THE_KY_21": 6, "KHOI_NGANH": 9}),
    ("uet_cs.csv", "UET", 136, {"CHUYEN_SAU": 21, "BO_TRO": 5}),
    (
        "hust_it1.csv",
        "HUST",
        136,
        {"BO_TRO_XH": 6, "MODUN_1_2_3_3TC": 6, "MODUN_1_2_3_2TC": 4, "MODUN_4_5": 6},
    ),
]


def _load(filename: str) -> Curriculum:
    return load_curriculum_csv((DATA_DIR / filename).read_bytes(), name=filename)


def test_curricula_come_from_several_institutions() -> None:
    assert len(OFFICIAL) >= 4 and len({inst for _, inst, _, _ in OFFICIAL}) >= 2
    sources = (DATA_DIR / "SOURCES.md").read_text(encoding="utf-8")
    for filename, *_ in OFFICIAL:
        assert f"`{filename}`" in sources


@pytest.mark.parametrize("filename,_inst,total,group_credits", OFFICIAL)
def test_credits_match_the_official_document(
    filename: str, _inst: str, total: int, group_credits: dict[str, int]
) -> None:
    cur = _load(filename)
    assert validate_curriculum(cur) == []
    mandatory = sum(c.credits for c in cur.courses if c.elective_group is None)
    assert mandatory + sum(group_credits.values()) == total
    assert {g.group_id for g in cur.elective_groups} == set(group_credits)
    for group in cur.elective_groups:
        if group.required_credits is not None:
            assert group.required_credits == group_credits[group.group_id]
            continue
        cheapest = sorted(c.credits for c in cur.courses if c.elective_group == group.group_id)
        assert sum(cheapest[: group.required_count]) >= group_credits[group.group_id]


@pytest.mark.parametrize("filename", [row[0] for row in OFFICIAL])
def test_derived_conditions_are_declared(filename: str) -> None:
    """Conditions that we added to the document's own are listed in the `derived_prereqs` column."""
    with (DATA_DIR / filename).open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            derived = set(filter(None, (row.get("derived_prereqs") or "").split(";")))
            assert derived <= set(row["prereqs"].split(";"))


@pytest.mark.parametrize("filename", [row[0] for row in OFFICIAL])
def test_graph_is_acyclic_and_schedules_are_optimal(filename: str) -> None:
    cur = _load(filename)
    nodes = [c.code for c in cur.courses]
    strict = [(p, c.code) for c in cur.courses for p in c.prereqs]
    weak = [(co, c.code) for c in cur.courses for co in c.coreqs]
    assert find_mixed_cycle(nodes, strict, weak) is None
    layout = compute_hasse_layers(cur)
    assert layout.hasse_edges and max(layout.layers.values()) >= 3
    assert schedule_unbounded(cur).status == "optimal"

    for k, credits in ((6, 18), (7, 22), (8, 24)):
        constraints = ScheduleConstraints(max_courses=k, max_credits=credits, start_term_parity="odd")
        heur = schedule_list_heuristic(cur, constraints)
        best = schedule_branch_and_bound(cur, constraints, time_limit_s=10.0)
        assert heur.status in ("optimal", "feasible")
        assert best.status == "optimal", (filename, k, credits, best.lb, best.ub)
        assert 6 <= best.total_semesters <= heur.total_semesters <= 12
