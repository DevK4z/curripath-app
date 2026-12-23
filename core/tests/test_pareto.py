from __future__ import annotations

import math
from pathlib import Path

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from curripath_core import (
    Course,
    Curriculum,
    CycleError,
    ElectiveGroup,
    ParetoPoint,
    ScheduleConstraints,
    compute_pareto_frontier,
    dominates,
    evaluate_schedule,
    load_curriculum_csv,
    non_dominated_filter,
)
from curripath_core.models import BalanceMetric, Parity

DATA_DIR = Path(__file__).resolve().parents[2] / "data"


def _assert_valid_schedule(
    cur: Curriculum,
    semesters: tuple[tuple[str, ...], ...],
    constraints: ScheduleConstraints,
    passed: set[str] | None = None,
) -> None:
    passed_set = passed or set()
    cmap = cur.course_map()
    term_of: dict[str, int] = {}

    for t_idx, sem in enumerate(semesters, start=1):
        if constraints.max_courses is not None:
            assert len(sem) <= constraints.max_courses, f"term {t_idx} exceeds max_courses"
        if constraints.max_credits is not None:
            assert sum(cmap[c].credits for c in sem) <= constraints.max_credits, (
                f"term {t_idx} exceeds max_credits"
            )
        term_parity = (
            constraints.start_term_parity
            if t_idx % 2 == 1
            else ("even" if constraints.start_term_parity == "odd" else "odd")
        )
        for code in sem:
            assert code in cmap
            assert code not in passed_set
            assert code not in term_of
            if constraints.use_parity and cmap[code].parity != "any":
                assert cmap[code].parity == term_parity, f"{code} parity mismatch at term {t_idx}"
            if code in constraints.min_term_for_course:
                assert t_idx >= constraints.min_term_for_course[code]
            term_of[code] = t_idx

    for c in cur.courses:
        if c.code in passed_set:
            continue
        if c.elective_group is None or c.code in constraints.forced_courses:
            assert c.code in term_of, f"mandatory/forced course {c.code} missing"

    needed_anyway = {
        c.code for c in cur.courses if c.elective_group is None or c.code in constraints.forced_courses
    } - passed_set
    stack = list(needed_anyway)
    while stack:
        c = cmap[stack.pop()]
        for dep in c.prereqs + (c.coreqs if constraints.use_coreqs else ()):
            if dep not in passed_set and dep not in needed_anyway:
                needed_anyway.add(dep)
                stack.append(dep)
    for g in cur.elective_groups:
        members = {c.code for c in cur.courses if c.elective_group == g.group_id}
        taken_in_group = len(members & (passed_set | set(term_of)))
        expected = max(g.required_count, len(members & (passed_set | needed_anyway)))
        assert taken_in_group == expected, f"group {g.group_id}: {taken_in_group} != {expected}"

    for code, t in term_of.items():
        for pre in cmap[code].prereqs:
            if pre not in passed_set:
                assert pre in term_of and term_of[pre] < t, f"prereq {pre}->{code} violated"
        if constraints.use_coreqs:
            for co in cmap[code].coreqs:
                if co not in passed_set:
                    assert co in term_of and term_of[co] <= t, f"coreq {co}->{code} violated"


def _assert_pareto_invariant(frontier: tuple[ParetoPoint, ...]) -> None:
    seen_objs: set[tuple[int, float, float]] = set()
    for i, a in enumerate(frontier):
        obj = (a.total_semesters, a.credit_imbalance, a.preference_score)
        assert obj not in seen_objs, f"duplicate objective vector {obj}"
        seen_objs.add(obj)
        for j, b in enumerate(frontier):
            if i == j:
                continue
            assert not dominates(a, b), f"frontier point {i} ({a}) dominates {j} ({b})"


def _assert_point_metrics(
    cur: Curriculum,
    point: ParetoPoint,
    prefs: dict[str, float] | None,
    balance_metric: BalanceMetric,
) -> None:
    recomputed = evaluate_schedule(cur, point.semesters, prefs, balance_metric, strategy=point.strategy)
    assert point.total_semesters == recomputed.total_semesters
    assert point.per_term_credits == recomputed.per_term_credits
    assert point.credit_std == pytest.approx(recomputed.credit_std)
    assert point.credit_range == recomputed.credit_range
    assert point.credit_imbalance == pytest.approx(recomputed.credit_imbalance)
    assert point.preference_score == pytest.approx(recomputed.preference_score)


def test_dominates_and_non_dominated_filter() -> None:
    p_best = ParetoPoint((("A",), ("B",)), 2, 0.0, 0.0, 0, 5.0, (3, 3), "s1")
    p_dom_by_h = ParetoPoint((("A",), ("B",), ("C",)), 3, 0.0, 0.0, 0, 5.0, (3, 3, 3), "s2")
    p_dom_by_imb = ParetoPoint((("A",), ("B",)), 2, 1.0, 1.0, 2, 5.0, (4, 2), "s3")
    p_dom_by_pref = ParetoPoint((("A",), ("B",)), 2, 0.0, 0.0, 0, 3.0, (3, 3), "s4")
    p_tradeoff = ParetoPoint((("A",), ("B",)), 2, 1.0, 1.0, 2, 9.0, (4, 2), "s5")
    p_dup = ParetoPoint((("B",), ("A",)), 2, 0.0, 0.0, 0, 5.0, (3, 3), "s6")

    assert dominates(p_best, p_dom_by_h)
    assert dominates(p_best, p_dom_by_imb)
    assert dominates(p_best, p_dom_by_pref)
    assert not dominates(p_best, p_best)
    assert not dominates(p_best, p_tradeoff)
    assert not dominates(p_tradeoff, p_best)
    assert not dominates(p_best, p_dup)

    frontier = non_dominated_filter([p_dom_by_h, p_dom_by_imb, p_dom_by_pref, p_tradeoff, p_dup, p_best])
    assert len(frontier) == 2
    assert frontier[0] == p_best
    assert frontier[1] == p_tradeoff
    _assert_pareto_invariant(frontier)


def test_evaluate_schedule_std_range_and_preference() -> None:
    cur = Curriculum(
        name="Eval",
        institution="VJU",
        courses=(
            Course(code="A", name="A", credits=4),
            Course(code="B", name="B", credits=2),
            Course(code="C", name="C", credits=3),
        ),
    )
    sems = (("A", "C"), ("B",))
    prefs = {"A": 2.0, "B": 1.0}
    pt_std = evaluate_schedule(cur, sems, prefs, balance_metric="std")
    assert pt_std.total_semesters == 2
    assert pt_std.per_term_credits == (7, 2)
    assert pt_std.credit_range == 5
    assert pt_std.credit_std == pytest.approx(2.5)
    assert pt_std.credit_imbalance == pytest.approx(2.5)
    # H = 2: term 1 weight = 2, term 2 weight = 1 -> 2.0*2 + 1.0*1 = 5.0
    assert pt_std.preference_score == pytest.approx(5.0)

    pt_rng = evaluate_schedule(cur, sems, prefs, balance_metric="range")
    assert pt_rng.credit_imbalance == 5.0

    # Trailing empty semesters are stripped cleanly
    pt_trim = evaluate_schedule(cur, (("A",), (), ()), prefs)
    assert pt_trim.total_semesters == 1
    assert pt_trim.per_term_credits == (4,)


def test_empty_infeasible_cycle_and_invalid_preferences() -> None:
    cur = Curriculum(
        name="Small",
        institution="VJU",
        courses=(
            Course(code="A", name="A", credits=4),
            Course(code="B", name="B", credits=3, prereqs=("A",)),
        ),
    )
    # All courses passed -> single empty schedule point
    empty_res = compute_pareto_frontier(cur, ScheduleConstraints(), passed={"A", "B"})
    assert len(empty_res.frontier) == 1
    assert empty_res.frontier[0].total_semesters == 0
    assert empty_res.frontier[0].credit_imbalance == 0.0
    assert empty_res.frontier[0].preference_score == 0.0

    # Infeasible limits
    bad_k = compute_pareto_frontier(cur, ScheduleConstraints(max_courses=0))
    assert bad_k.frontier == ()
    assert bad_k.warning is not None

    bad_l = compute_pareto_frontier(cur, ScheduleConstraints(max_credits=0))
    assert bad_l.frontier == ()
    assert bad_l.warning is not None

    too_tight = compute_pareto_frontier(cur, ScheduleConstraints(max_credits=2))
    assert too_tight.frontier == ()
    assert too_tight.warning is not None

    # Invalid preferences
    with pytest.raises(ValueError):
        compute_pareto_frontier(cur, ScheduleConstraints(), preferences={"UNKNOWN": 1.0})
    with pytest.raises(ValueError):
        compute_pareto_frontier(cur, ScheduleConstraints(), preferences={"A": math.inf})
    with pytest.raises(ValueError):
        compute_pareto_frontier(cur, ScheduleConstraints(), preferences={"A": math.nan})

    # Cycle raises CycleError
    cyc = Curriculum(
        name="Cyc",
        institution="Test",
        courses=(
            Course(code="X", name="X", credits=3, prereqs=("Y",)),
            Course(code="Y", name="Y", credits=3, prereqs=("X",)),
        ),
    )
    with pytest.raises(CycleError):
        compute_pareto_frontier(cyc, ScheduleConstraints())


def test_real_curriculum_vju_cse_pareto_validity_and_tradeoffs() -> None:
    cur = load_curriculum_csv((DATA_DIR / "vju_cse.csv").read_bytes(), name="BCSE", institution="VJU")
    constraints = ScheduleConstraints(
        max_courses=7,
        max_credits=22,
        start_term_parity="odd",
        use_parity=True,
        use_coreqs=True,
    )
    prefs = {"CSE3034": 5.0, "AET2014": 3.0, "CSE3003": 4.0}
    res = compute_pareto_frontier(
        cur,
        constraints,
        preferences=prefs,
        balance_metric="std",
        extra_terms=3,
        seed=2026,
        time_limit_s=4.0,
    )
    assert len(res.frontier) >= 2
    assert res.candidates_evaluated >= len(res.frontier)
    _assert_pareto_invariant(res.frontier)
    for pt in res.frontier:
        _assert_valid_schedule(cur, pt.semesters, constraints)
        _assert_point_metrics(cur, pt, prefs, "std")

    # Determinism check with identical seed
    res_again = compute_pareto_frontier(
        cur,
        constraints,
        preferences=prefs,
        balance_metric="std",
        extra_terms=3,
        seed=2026,
        time_limit_s=4.0,
    )
    assert [
        (p.total_semesters, p.credit_imbalance, p.preference_score) for p in res.frontier
    ] == [
        (p.total_semesters, p.credit_imbalance, p.preference_score) for p in res_again.frontier
    ]


def test_balance_metric_range_and_preference_swap_effect() -> None:
    cur = Curriculum(
        name="Tradeoff",
        institution="VJU",
        courses=(
            Course(code="M1", name="Heavy", credits=6),
            Course(code="M2", name="Med1", credits=4),
            Course(code="M3", name="Med2", credits=3),
            Course(code="M4", name="FavLight", credits=2),
            Course(code="M5", name="Light", credits=2),
            Course(code="M6", name="Cap", credits=3),
        ),
    )
    constraints = ScheduleConstraints(max_courses=3, max_credits=10)
    prefs = {"M4": 10.0, "M5": 1.0}
    res = compute_pareto_frontier(
        cur,
        constraints,
        preferences=prefs,
        balance_metric="range",
        extra_terms=2,
        max_frontier=20,
    )
    assert len(res.frontier) >= 2
    _assert_pareto_invariant(res.frontier)
    for pt in res.frontier:
        _assert_valid_schedule(cur, pt.semesters, constraints)
        _assert_point_metrics(cur, pt, prefs, "range")
    # At least one point should place preferred course M4 in semester 1
    assert any("M4" in pt.semesters[0] for pt in res.frontier)


def test_crowding_pruning_preserves_extremes_and_non_dominance() -> None:
    cur = Curriculum(
        name="Crowd",
        institution="VJU",
        courses=tuple(Course(code=f"C{i}", name=f"C{i}", credits=2 + (i % 4)) for i in range(10)),
    )
    constraints = ScheduleConstraints(max_courses=4, max_credits=12)
    prefs = {"C0": 5.0, "C1": 3.0, "C2": 1.0}
    full = compute_pareto_frontier(
        cur, constraints, preferences=prefs, extra_terms=4, max_frontier=100, time_limit_s=3.0
    )
    capped = compute_pareto_frontier(
        cur, constraints, preferences=prefs, extra_terms=4, max_frontier=2, time_limit_s=3.0
    )
    assert len(capped.frontier) <= 2
    _assert_pareto_invariant(capped.frontier)
    if len(full.frontier) >= 2:
        assert capped.frontier[0].total_semesters == full.frontier[0].total_semesters
        assert capped.frontier[-1].total_semesters >= capped.frontier[0].total_semesters


def test_elective_groups_and_coreq_parity_in_pareto() -> None:
    cur = Curriculum(
        name="Elec",
        institution="VJU",
        courses=(
            Course(code="A", name="A", credits=3, parity="odd"),
            Course(code="B", name="B", credits=3, prereqs=("A",), parity="even"),
            Course(code="C", name="C", credits=2, coreqs=("B",), parity="any"),
            Course(code="E1", name="E1", credits=4, parity="odd", elective_group="G1"),
            Course(code="E2", name="E2", credits=3, parity="even", elective_group="G1"),
            Course(code="E3", name="E3", credits=2, parity="any", elective_group="G1"),
        ),
        elective_groups=(ElectiveGroup(group_id="G1", required_count=2),),
    )
    constraints = ScheduleConstraints(max_courses=2, max_credits=7, start_term_parity="odd")
    prefs = {"E2": 5.0, "E3": 4.0}
    res = compute_pareto_frontier(cur, constraints, preferences=prefs, extra_terms=2)
    assert len(res.frontier) >= 1
    _assert_pareto_invariant(res.frontier)
    for pt in res.frontier:
        _assert_valid_schedule(cur, pt.semesters, constraints)
        _assert_point_metrics(cur, pt, prefs, "std")


@st.composite
def random_dag_curricula(
    draw: st.DrawFn,
) -> tuple[Curriculum, ScheduleConstraints, dict[str, float], BalanceMetric]:
    n = draw(st.integers(min_value=2, max_value=10))
    parity_strat: st.SearchStrategy[Parity] = st.sampled_from(("any", "any", "any", "odd", "even"))
    courses: list[Course] = []
    for i in range(n):
        earlier = [f"C{j}" for j in range(i)]
        prereqs = tuple(u for u in earlier if draw(st.booleans()) and draw(st.integers(0, 3)) == 0)
        coreqs = tuple(
            u
            for u in earlier
            if u not in prereqs and draw(st.integers(0, 9)) == 0
        )
        courses.append(
            Course(
                code=f"C{i}",
                name=f"Course {i}",
                credits=draw(st.integers(min_value=1, max_value=4)),
                prereqs=prereqs,
                coreqs=coreqs,
                parity=draw(parity_strat),
            )
        )
    max_cr = max(c.credits for c in courses)
    constraints = ScheduleConstraints(
        max_courses=draw(st.one_of(st.none(), st.integers(min_value=2, max_value=5))),
        max_credits=draw(st.one_of(st.none(), st.integers(min_value=max_cr + 1, max_value=max_cr + 10))),
        start_term_parity=draw(st.sampled_from(("odd", "even"))),
        use_parity=draw(st.booleans()),
        use_coreqs=draw(st.booleans()),
    )
    use_prefs = draw(st.booleans())
    prefs = (
        {c.code: float(draw(st.integers(min_value=0, max_value=5))) for c in courses}
        if use_prefs
        else {}
    )
    metric: BalanceMetric = draw(st.sampled_from(("std", "range")))
    return Curriculum(name="Rnd", institution="Test", courses=tuple(courses)), constraints, prefs, metric


@given(data=random_dag_curricula())
@settings(max_examples=40, deadline=None)
def test_property_pareto_frontier_valid_and_non_dominated(
    data: tuple[Curriculum, ScheduleConstraints, dict[str, float], BalanceMetric],
) -> None:
    cur, constraints, prefs, metric = data
    res = compute_pareto_frontier(
        cur,
        constraints,
        preferences=prefs,
        balance_metric=metric,
        extra_terms=2,
        max_candidates=60,
        max_frontier=20,
        seed=42,
        time_limit_s=1.5,
    )
    _assert_pareto_invariant(res.frontier)
    for pt in res.frontier:
        _assert_valid_schedule(cur, pt.semesters, constraints)
        _assert_point_metrics(cur, pt, prefs, metric)
