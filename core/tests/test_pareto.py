from __future__ import annotations

import itertools
import statistics
from dataclasses import replace
from pathlib import Path

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from test_scheduling import _assert_valid_schedule

from curripath_core import (
    Course,
    Curriculum,
    ElectiveGroup,
    ParetoPoint,
    ScheduleConstraints,
    ScheduleResult,
    load_curriculum_csv,
    non_dominated,
    pareto_semesters_balance,
    schedule_branch_and_bound,
)
from curripath_core.models import Parity

DATA = Path(__file__).resolve().parents[2] / "data"


def _dominates(a: ParetoPoint, b: ParetoPoint) -> bool:
    x, y = (a.schedule.total_semesters, a.std_dev), (b.schedule.total_semesters, b.std_dev)
    return x[0] <= y[0] and x[1] <= y[1] + 1e-12 and (x[0] < y[0] or x[1] < y[1] - 1e-12)


def _point(*loads: int) -> ParetoPoint:
    n = len(loads)
    schedule = ScheduleResult("feasible", tuple((f"C{t}",) for t in range(n)), n, 1, n, 0.0, 0.0, "x")
    return ParetoPoint(schedule, loads, statistics.pstdev(loads), max(loads) - min(loads), 0.0, False)


@st.composite
def _problems(draw: st.DrawFn, largest: int = 8) -> tuple[Curriculum, ScheduleConstraints]:
    n = draw(st.integers(1, largest))
    parity: st.SearchStrategy[Parity] = st.sampled_from(("any", "any", "any", "odd", "even"))
    courses = []
    for v in range(n):
        links = draw(st.lists(st.sampled_from(("", "", "", "pre", "co")), min_size=v, max_size=v))
        courses.append(
            Course(
                code=f"C{v}",
                name=f"C{v}",
                credits=draw(st.integers(1, 5)),
                prereqs=tuple(f"C{u}" for u, kind in enumerate(links) if kind == "pre"),
                coreqs=tuple(f"C{u}" for u, kind in enumerate(links) if kind == "co"),
                parity=draw(parity),
                recommended_term=draw(st.sampled_from((None, None, 1, 3, 6))),
            )
        )
    limits = ScheduleConstraints(
        max_courses=draw(st.sampled_from((None, 1, 2, 3))),
        max_credits=draw(st.sampled_from((None, 5, 7, 10))),
        start_term_parity=draw(st.sampled_from(("odd", "even"))),
    )
    return Curriculum("T", "VJU", tuple(courses)), limits


def _least_std(cur: Curriculum, c: ScheduleConstraints, semesters: int) -> float | None:
    """Every assignment of courses to exactly `semesters` semesters, the last one not empty."""
    best: float | None = None
    for terms in itertools.product(range(1, semesters + 1), repeat=len(cur.courses)):
        if max(terms) != semesters:
            continue
        at = {x.code: t for x, t in zip(cur.courses, terms)}
        loads = [0] * semesters
        counts = [0] * semesters
        ok = True
        for x, t in zip(cur.courses, terms):
            parity = c.start_term_parity if t % 2 else ("even" if c.start_term_parity == "odd" else "odd")
            ok = ok and x.parity in ("any", parity)
            ok = ok and all(at[p] < t for p in x.prereqs) and all(at[q] <= t for q in x.coreqs)
            loads[t - 1] += x.credits
            counts[t - 1] += 1
        ok = ok and (c.max_courses is None or max(counts) <= c.max_courses)
        ok = ok and (c.max_credits is None or max(loads) <= c.max_credits)
        if ok:
            std = statistics.pstdev(loads)
            best = std if best is None else min(best, std)
    return best


@settings(max_examples=120, deadline=None)
@given(_problems())
def test_property_front_is_valid_and_has_no_dominated_point(
    case: tuple[Curriculum, ScheduleConstraints],
) -> None:
    cur, c = case
    shortest = schedule_branch_and_bound(cur, c)
    res = pareto_semesters_balance(cur, c)
    assert res.status == shortest.status
    if shortest.status == "infeasible":
        assert res.points == res.front == ()
        return
    for p in res.points:
        _assert_valid_schedule(cur, p.schedule.semesters, c)
        assert len(p.schedule.semesters) == p.schedule.total_semesters and p.schedule.semesters[-1]
        assert p.term_credits == tuple(
            sum(cur.course_map()[x].credits for x in sem) for sem in p.schedule.semesters
        )
        assert p.std_dev == pytest.approx(statistics.pstdev(p.term_credits), abs=1e-9)
        assert p.credit_range == max(p.term_credits) - min(p.term_credits)
        assert p.std_lower_bound <= p.std_dev + 1e-12
        assert p.schedule.lb <= p.schedule.total_semesters
    assert not any(_dominates(a, b) for a in res.front for b in res.front)
    # Everything left out is beaten or equalled by a point of the front.
    for p in res.points:
        assert p in res.front or any(
            _dominates(q, p) or (q.schedule.total_semesters, q.std_dev) == (p.schedule.total_semesters, p.std_dev)
            for q in res.front
        )
    assert res.front[0].schedule.total_semesters == shortest.total_semesters


@settings(max_examples=60, deadline=None)
@given(_problems(largest=5))
def test_property_balance_never_beats_brute_force_and_proofs_are_right(
    case: tuple[Curriculum, ScheduleConstraints],
) -> None:
    cur, c = case
    for p in pareto_semesters_balance(cur, c, extra_semesters=1).points:
        least = _least_std(cur, c, p.schedule.total_semesters)
        assert least is not None and least <= p.std_dev + 1e-9
        assert p.std_lower_bound <= least + 1e-9
        if p.balance_proven:
            assert p.std_dev == pytest.approx(least, abs=1e-9)


def test_non_dominated_keeps_ties_once_and_prefers_the_smaller_range() -> None:
    a, b, worse, same = _point(6, 0), _point(3, 3, 3), _point(4, 1, 1, 2), _point(0, 6)
    assert non_dominated([worse, b, a, same]) == (a, b)
    assert non_dominated([]) == ()
    # Same total (6) and same sum of squares (18), so the same variance, but the ranges are 4 and 3.
    wide, narrow = _point(4, 1, 1, 0), _point(3, 0, 3, 0)
    assert wide.std_dev == narrow.std_dev and wide.credit_range > narrow.credit_range
    assert non_dominated([wide, narrow]) == non_dominated([narrow, wide]) == (narrow,)


def test_shortest_schedule_is_levelled_and_one_more_semester_can_be_worth_it() -> None:
    # D (1 credit) follows A, so two semesters give 8 + 5 at best and three give 4 + 5 + 4.
    cur = Curriculum(
        "T",
        "VJU",
        (
            Course("A", "A", 4),
            Course("B", "B", 4),
            Course("C", "C", 4),
            Course("D", "D", 1, prereqs=("A",)),
        ),
    )
    res = pareto_semesters_balance(cur, ScheduleConstraints(max_credits=9))
    assert [(p.schedule.total_semesters, p.term_credits) for p in res.front][0] == (2, (8, 5))
    three = next(p for p in res.front if p.schedule.total_semesters == 3)
    assert sorted(three.term_credits) == [4, 4, 5] and three.balance_proven
    assert three.schedule.status == "feasible" and three.schedule.lb == 2 and three.schedule.gap == pytest.approx(1 / 3)
    assert res.front[0].schedule.status == "optimal"


def test_nothing_left_infeasible_and_schedules_that_cannot_grow() -> None:
    one = Curriculum("T", "VJU", (Course("A", "A", 3),))
    assert pareto_semesters_balance(one, ScheduleConstraints(), passed={"A"}).points == ()
    res = pareto_semesters_balance(one, ScheduleConstraints(max_credits=2))
    assert res.status == "infeasible" and res.front == () and res.stop_reason
    with pytest.raises(ValueError):
        pareto_semesters_balance(one, ScheduleConstraints(), extra_semesters=-1)
    # An odd-only course cannot use an added even semester.
    odd = Curriculum("T", "VJU", (Course("A", "A", 3, parity="odd"),))
    assert [p.schedule.total_semesters for p in pareto_semesters_balance(odd, ScheduleConstraints()).front] == [1]
    # Two of them can: semester 2 stays empty, semester 3 is used.
    pair = Curriculum("T", "VJU", (Course("A", "A", 3, parity="odd"), Course("B", "B", 4, parity="odd")))
    loads = [p.term_credits for p in pareto_semesters_balance(pair, ScheduleConstraints()).points]
    assert loads[0] == (7,) and sorted(loads[1]) == [0, 3, 4]


def test_forced_electives_corequisites_and_the_plan_are_kept() -> None:
    cur = Curriculum(
        "T",
        "VJU",
        (
            Course("X", "X", 2, coreqs=("Y",)),
            Course("Y", "Y", 2, coreqs=("X",)),
            Course("E1", "E1", 3, elective_group="G"),
            Course("E2", "E2", 3, elective_group="G"),
            Course("TH", "Thesis", 4, recommended_term=8),
        ),
        (ElectiveGroup("G", 1),),
    )
    c = ScheduleConstraints(max_credits=8, forced_courses=frozenset({"E2"}))
    res = pareto_semesters_balance(cur, c)
    for p in res.points:
        _assert_valid_schedule(cur, p.schedule.semesters, c)
        at = {x: t for t, sem in enumerate(p.schedule.semesters) for x in sem}
        assert at["X"] == at["Y"] and "E1" not in at
        assert "TH" in p.schedule.semesters[-1]


@pytest.mark.parametrize("filename", ["vju_cse.csv", "vju_emjm.csv", "uet_cs.csv", "hust_it1.csv"])
def test_real_curricula(filename: str) -> None:
    cur = load_curriculum_csv((DATA / filename).read_bytes(), name=filename)
    c = ScheduleConstraints(max_courses=7, max_credits=22)
    # The seed is fixed, but a search cut off by the clock stops at a different point each time. Coverage on
    # a slow machine takes longer than the default 5 s, so give the search time to finish.
    res = pareto_semesters_balance(cur, c, time_limit_s=120)
    assert res.status == "optimal"
    for p in res.points:
        _assert_valid_schedule(cur, p.schedule.semesters, c)
    assert res.front[0].std_dev <= res.points[0].std_dev
    again = pareto_semesters_balance(replace(cur), c, time_limit_s=120)
    assert [p.schedule.semesters for p in again.points] == [p.schedule.semesters for p in res.points]
