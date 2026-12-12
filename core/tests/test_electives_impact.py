from __future__ import annotations

import math
import random
from fractions import Fraction

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from ortools.sat.python import cp_model

from curripath_core.electives import (
    missing_prerequisites,
    recommend_electives_exact,
    recommend_electives_greedy,
    recommend_electives_ilp,
)
from curripath_core.ilp import solve_cover_ilp, solve_cover_lp
from curripath_core.impact import analyze_failure_impact
from curripath_core.models import (
    Course,
    Curriculum,
    ElectiveGroup,
    ScheduleConstraints,
)
from curripath_core.scheduling import schedule_branch_and_bound


def _harmonic(d: int) -> float:
    return sum(1.0 / i for i in range(1, d + 1))


def test_weighted_set_cover_greedy_vs_exact_trap() -> None:
    """T6: Classic WSC trap where Chvatal greedy is strictly suboptimal yet <= H(d)*OPT."""
    cur = Curriculum(
        name="WSCTrap",
        institution="VJU",
        courses=(
            Course(code="M1", name="Math 1", credits=3),
            Course(code="M2", name="Math 2", credits=3, prereqs=("M1",)),
            Course(
                code="E_BIG",
                name="Big",
                credits=5,
                elective_group="G1",
                skills=("s1", "s2", "s3"),
            ),
            Course(
                code="E_A",
                name="Part A",
                credits=4,
                prereqs=("M2",),
                elective_group="G1",
                skills=("s1", "s2"),
            ),
            Course(
                code="E_B",
                name="Part B",
                credits=4,
                elective_group="G1",
                skills=("s3", "s4"),
            ),
            Course(
                code="E_C",
                name="Tail",
                credits=5,
                elective_group="G1",
                skills=("s4",),
            ),
        ),
        elective_groups=(ElectiveGroup(group_id="G1", required_count=1),),
    )
    target = {"s1", "s2", "s3", "s4"}
    greedy = recommend_electives_greedy(cur, target)
    exact = recommend_electives_exact(cur, target)

    assert greedy.covered_skills == frozenset(target)
    assert greedy.uncoverable_skills == frozenset()
    assert greedy.total_credits == 9  # E_BIG (5) + E_B (4)

    assert exact.status == "optimal"
    assert exact.covered_skills == frozenset(target)
    assert exact.uncoverable_skills == frozenset()
    assert exact.total_credits == 8  # E_A (4) + E_B (4)
    assert set(exact.selected_courses) == {"E_A", "E_B"}
    assert exact.lb == 8.0 and exact.ub == 8.0 and exact.gap == 0.0
    assert greedy.total_credits <= _harmonic(3) * exact.total_credits + 1e-9

    # Check F4->F3 helper: missing prereqs for E_A when M1 is passed
    assert missing_prerequisites(cur, {"E_A", "E_B"}, passed={"M1"}) == ["M2"]
    assert missing_prerequisites(cur, {"E_A", "E_B"}, passed=set()) == ["M1", "M2"]


def test_uncoverable_target_skills_review_focus_5() -> None:
    """Review Focus #5: uncoverable skills do not crash; coverable skills still solved optimally."""
    cur = Curriculum(
        name="PartialSkills",
        institution="VJU",
        courses=(
            Course(code="E1", name="ML", credits=3, elective_group="G1", skills=("python", "ml")),
            Course(code="E2", name="NLP", credits=4, elective_group="G1", skills=("ml", "nlp")),
            Course(code="M1", name="Core", credits=3, skills=("git",)),
        ),
    )
    target = {"python", "nlp", "quantum_teleportation", "git"}
    greedy = recommend_electives_greedy(cur, target, passed={"M1"}, electives_only=True)
    exact = recommend_electives_exact(cur, target, passed={"M1"}, electives_only=True)

    # 'git' is already covered by passed course M1; 'quantum_teleportation' is uncoverable.
    assert greedy.uncoverable_skills == frozenset({"quantum_teleportation"})
    assert exact.uncoverable_skills == frozenset({"quantum_teleportation"})
    assert greedy.covered_skills == frozenset({"python", "nlp", "git"})
    assert exact.covered_skills == frozenset({"python", "nlp", "git"})
    assert set(exact.selected_courses) == {"E1", "E2"}
    assert exact.total_credits == 7


def test_post_exam_failure_impact_parity_and_locked_prefix() -> None:
    """F5: Failing odd-only course at term 1 keeps term 1 fixed and pushes retake to term 3."""
    cur = Curriculum(
        name="ImpactParity",
        institution="VJU",
        courses=(
            Course(code="A", name="Math Odd", credits=3, parity="odd"),
            Course(code="B", name="CS Any", credits=3, parity="any"),
            Course(code="C", name="Adv", credits=3, prereqs=("A",), parity="any"),
            Course(code="D", name="Side", credits=3, prereqs=("B",), parity="any"),
        ),
    )
    constraints = ScheduleConstraints(max_courses=2, start_term_parity="odd", use_parity=True)
    baseline = schedule_branch_and_bound(cur, constraints)
    assert baseline.total_semesters == 2
    assert set(baseline.semesters[0]) == {"A", "B"}
    assert set(baseline.semesters[1]) == {"C", "D"}

    # Fail A in term 1: B remains completed in term 1; D CANNOT be pulled back into term 1!
    # A is odd-only -> cannot retake in term 2 (even), must retake in term 3 (odd), pushing C to term 4!
    impact = analyze_failure_impact(cur, baseline, ["A"], constraints)
    assert impact.fail_term == 1
    assert impact.baseline_semesters == 2
    assert impact.new_semesters == 4
    assert impact.delay_semesters == 2
    assert impact.new_schedule.semesters[0] == ("B",)
    # Check A is in term 3 (index 2) and C is in term 4 (index 3)
    term_of = {
        code: idx + 1
        for idx, sem in enumerate(impact.new_schedule.semesters)
        for code in sem
    }
    assert term_of["B"] == 1
    assert term_of["D"] >= 2
    assert term_of["A"] == 3
    assert term_of["C"] == 4
    affected_map = {c: (old_t, new_t) for c, old_t, new_t in impact.affected_courses}
    assert affected_map["A"] == (1, 3)
    assert affected_map["C"] == (2, 4)


def test_failure_impact_elective_substitution_toggle() -> None:
    """F5: allow_elective_substitution=True allows swapping a failed odd-only elective to an even one."""
    cur = Curriculum(
        name="ElectiveSwap",
        institution="VJU",
        courses=(
            Course(code="M1", name="Core 1", credits=3, parity="any"),
            Course(code="E_ODD", name="Odd Elec", credits=3, parity="odd", elective_group="G1"),
            Course(code="E_EVEN", name="Even Elec", credits=3, parity="even", elective_group="G1"),
        ),
        elective_groups=(ElectiveGroup(group_id="G1", required_count=1),),
    )
    constraints = ScheduleConstraints(max_courses=2, start_term_parity="odd", use_parity=True)
    baseline = schedule_branch_and_bound(cur, constraints)
    assert baseline.total_semesters == 1
    assert set(baseline.semesters[0]) == {"M1", "E_ODD"}

    # Without substitution: must retake E_ODD at term 3 (odd) -> delay = +2
    no_swap = analyze_failure_impact(
        cur, baseline, ["E_ODD"], constraints, allow_elective_substitution=False
    )
    assert no_swap.new_semesters == 3
    assert no_swap.delay_semesters == 2

    # With substitution: can take E_EVEN at term 2 (even) -> delay = +1!
    with_swap = analyze_failure_impact(
        cur, baseline, ["E_ODD"], constraints, allow_elective_substitution=True
    )
    assert with_swap.new_semesters == 2
    assert with_swap.delay_semesters == 1
    assert "E_EVEN" in with_swap.new_schedule.semesters[1]


@st.composite
def _random_wsc_instance(draw: st.DrawFn) -> tuple[Curriculum, set[str]]:
    n_skills = draw(st.integers(min_value=2, max_value=7))
    all_skills = [f"s{i}" for i in range(n_skills)]
    n_courses = draw(st.integers(min_value=2, max_value=9))
    courses: list[Course] = []
    for i in range(n_courses):
        cr = draw(st.integers(min_value=1, max_value=6))
        sk = tuple(
            s for s in all_skills if draw(st.floats(min_value=0.0, max_value=1.0)) < 0.45
        )
        courses.append(Course(code=f"E{i}", name=f"Elec {i}", credits=cr, elective_group="G1", skills=sk))
    target = {s for s in all_skills if draw(st.floats(min_value=0.0, max_value=1.0)) < 0.7}
    if not target:
        target = {all_skills[0]}
    return Curriculum(name="RndWSC", institution="T", courses=tuple(courses)), target


@settings(max_examples=40, deadline=None)
@given(_random_wsc_instance())
def test_property_wsc_chvatal_and_exact_m2_invariant_6(case: tuple[Curriculum, set[str]]) -> None:
    """M2 Invariant #6: exact WSC <= greedy WSC <= H(d) * exact WSC, both cover all coverable skills."""
    cur, target = case
    greedy = recommend_electives_greedy(cur, target)
    exact = recommend_electives_exact(cur, target)

    assert greedy.covered_skills == exact.covered_skills
    assert greedy.uncoverable_skills == exact.uncoverable_skills
    assert exact.status == "optimal"
    assert exact.total_credits <= greedy.total_credits

    if exact.total_credits > 0:
        max_d = max((len(set(c.skills) & exact.covered_skills) for c in cur.courses), default=1)
        assert greedy.total_credits <= _harmonic(max(1, max_d)) * exact.total_credits + 1e-9


@st.composite
def _random_impact_case(draw: st.DrawFn) -> tuple[Curriculum, ScheduleConstraints, int]:
    n = draw(st.integers(min_value=3, max_value=8))
    prereqs: dict[int, list[str]] = {i: [] for i in range(n)}
    for i in range(n):
        for j in range(i + 1, n):
            if draw(st.floats(min_value=0.0, max_value=1.0)) < 0.35:
                prereqs[j].append(f"C{i}")
    courses = tuple(
        Course(code=f"C{i}", name=f"Course {i}", credits=3, prereqs=tuple(prereqs[i]))
        for i in range(n)
    )
    k = draw(st.integers(min_value=1, max_value=3))
    fail_idx = draw(st.integers(min_value=0, max_value=n - 1))
    return Curriculum(name="RndImpact", institution="T", courses=courses), ScheduleConstraints(max_courses=k), fail_idx


@settings(max_examples=30, deadline=None)
@given(_random_impact_case())
def test_property_failure_impact_monotonicity_m2_invariant_7(
    case: tuple[Curriculum, ScheduleConstraints, int],
) -> None:
    """M2 Invariant #7: under exact B&B, failing a course never shortens makespan & keeps prefix fixed."""
    cur, constraints, fail_idx = case
    baseline = schedule_branch_and_bound(cur, constraints)
    failed_code = f"C{fail_idx}"
    impact = analyze_failure_impact(cur, baseline, [failed_code], constraints)

    assert impact.delay_semesters >= 0
    assert impact.new_semesters == baseline.total_semesters + impact.delay_semesters
    # Every non-failed course in terms 1..fail_term stayed in the exact same term
    for t_idx in range(impact.fail_term):
        expected_kept = tuple(c for c in baseline.semesters[t_idx] if c != failed_code)
        assert impact.new_schedule.semesters[t_idx] == expected_kept


def test_impact_validation_errors_and_heuristic_mode() -> None:
    cur = Curriculum(
        name="Small",
        institution="VJU",
        courses=(
            Course(code="A", name="A", credits=3),
            Course(code="B", name="B", credits=3, prereqs=("A",)),
        ),
    )
    c = ScheduleConstraints(max_courses=2)
    base = schedule_branch_and_bound(cur, c)
    with pytest.raises(ValueError):
        analyze_failure_impact(cur, base, [], c)
    with pytest.raises(ValueError):
        analyze_failure_impact(cur, base, ["NO_SUCH"], c)

    res_h = analyze_failure_impact(cur, base, ["A"], c, algorithm="list_heuristic")
    assert res_h.delay_semesters == 1
    assert res_h.new_semesters == 3

    # Regression for review #4: unknown course in baseline raises ValueError (not KeyError)
    from curripath_core.models import ScheduleResult
    bad_base = ScheduleResult(
        status="feasible",
        semesters=(("A", "GHOST"), ("B",)),
        total_semesters=2,
        lb=2,
        ub=2,
        gap=0.0,
        runtime_ms=0.0,
        algorithm="baseline",
    )
    with pytest.raises(ValueError):
        analyze_failure_impact(cur, bad_base, ["A"], c)


def _solve_cpsat_cover(cur: Curriculum, target: set[str]) -> int:
    model = cp_model.CpModel()
    x = {c.code: model.new_bool_var(c.code) for c in cur.courses}
    for skill in target:
        covering = [x[c.code] for c in cur.courses if skill in c.skills]
        if covering:
            model.add_bool_or(covering)
    model.minimize(sum(c.credits * x[c.code] for c in cur.courses))
    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    assert solver.solve(model) == cp_model.OPTIMAL
    return int(solver.objective_value)


def test_ilp_matches_cpsat_and_lp_bounds_hold() -> None:
    """T6: the integer program is exact, and LP <= OPT <= greedy <= H(d) * LP (Chvatal, via duality)."""
    rng = random.Random(7)
    fractional_roots = 0
    for _ in range(120):
        skills = [f"s{i}" for i in range(rng.randint(3, 12))]
        cur = Curriculum(
            name="Cover",
            institution="T",
            courses=tuple(
                Course(
                    code=f"E{i}",
                    name=f"E{i}",
                    credits=rng.randint(1, 5),
                    elective_group="G",
                    skills=tuple(s for s in skills if rng.random() < 0.3),
                )
                for i in range(rng.randint(3, 18))
            ),
        )
        target = set(skills)
        ilp = recommend_electives_ilp(cur, target)
        bnb = recommend_electives_exact(cur, target)
        greedy = recommend_electives_greedy(cur, target)
        opt = _solve_cpsat_cover(cur, target)
        assert ilp.status == "optimal"
        assert ilp.total_credits == bnb.total_credits == opt
        picked = {s for c in cur.courses if c.code in ilp.selected_courses for s in c.skills}
        assert picked >= target - ilp.uncoverable_skills
        assert ilp.lp_bound is not None and ilp.lp_bound <= opt + 1e-9
        d = max((len(set(c.skills) & ilp.covered_skills) for c in cur.courses), default=1)
        assert greedy.total_credits <= _harmonic(max(1, d)) * ilp.lp_bound + 1e-6
        fractional_roots += ilp.lp_bound % 1 > 1e-9
    assert fractional_roots > 5


def test_ilp_branches_when_the_relaxation_is_fractional_and_reports_a_bound_on_timeout() -> None:
    # Odd cycle: the relaxation takes one half of each course (2.5), any real choice needs three.
    ring = [[i, (i + 1) % 5] for i in range(5)]
    lp = solve_cover_lp([1] * 5, ring)
    assert lp.value == Fraction(5, 2)
    assert lp.x == (Fraction(1, 2),) * 5
    assert sum(lp.y) == lp.value
    res = solve_cover_ilp([1] * 5, ring, incumbent=range(5))
    assert (res.cost, res.lower_bound, res.timed_out) == (3, 3, False)

    stopped = solve_cover_ilp([1] * 5, ring, incumbent=range(5), deadline=0.0)
    assert stopped.timed_out and stopped.nodes == 1
    assert (stopped.cost, stopped.lower_bound) == (5, 3)

    with pytest.raises(ValueError):
        solve_cover_lp([1], [[]])


def test_ilp_with_nothing_left_to_cover() -> None:
    cur = Curriculum(
        name="Done",
        institution="T",
        courses=(Course(code="E", name="E", credits=3, elective_group="G", skills=("ml",)),),
    )
    res = recommend_electives_ilp(cur, {"ml", "unknown"}, passed={"E"})
    assert (res.status, res.selected_courses, res.algorithm) == ("optimal", (), "ilp")
    assert res.uncoverable_skills == {"unknown"}
