from __future__ import annotations

import itertools
import math
import random
from collections.abc import Callable, Sequence
from fractions import Fraction

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from ortools.sat.python import cp_model

from curripath_core import electives, ilp, rank_failure_risks
from curripath_core.electives import (
    _compute_gap,
    _fractional_density_lb,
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
    SkillCoverResult,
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

    ranking = rank_failure_risks(
        cur, baseline, constraints, allow_elective_substitution=True,
        algorithm="branch_and_bound", time_limit_per_course_s=1.0,
    )
    elective = next(item for item in ranking.items if item.code == "E_ODD")
    assert elective.impact.new_schedule.semesters == with_swap.new_schedule.semesters
    assert elective.earliest_term == 1
    assert elective.shifted_count == 0
    assert ranking.max_delay == 1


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


# --- Edge cases that target surviving mutants of electives.py and ilp.py (R3) ---

Recommender = Callable[..., SkillCoverResult]
RECOMMENDERS = [
    pytest.param(recommend_electives_greedy, "chvatal_greedy", id="greedy"),
    pytest.param(recommend_electives_exact, "exact_bnb", id="exact"),
    pytest.param(recommend_electives_ilp, "ilp", id="ilp"),
]


class _FakeClock:
    """Stands in for the `time` module: reads 100.0 first, then moves on by `step` seconds per call."""

    def __init__(self, step: float) -> None:
        self.step = step
        self.now = 100.0 - step

    def perf_counter(self) -> float:
        self.now += self.step
        return self.now


def _use_clock(monkeypatch: pytest.MonkeyPatch, step: float) -> _FakeClock:
    clock = _FakeClock(step)
    monkeypatch.setattr(electives, "time", clock)
    monkeypatch.setattr(ilp, "time", clock)
    return clock


def _electives(*specs: tuple[str, int, tuple[str, ...]]) -> Curriculum:
    return Curriculum(
        name="Edge",
        institution="T",
        courses=tuple(
            Course(code=code, name=code, credits=credits, elective_group="G", skills=skills)
            for code, credits, skills in specs
        ),
    )


def _covers(cur: Curriculum, res: SkillCoverResult) -> bool:
    picked = [c for c in cur.courses if c.code in res.selected_courses]
    return {s for c in picked for s in c.skills} >= res.covered_skills and res.total_credits == sum(
        c.credits for c in picked
    )


def test_gap_formula() -> None:
    assert _compute_gap(3.0, None) is None
    assert _compute_gap(0.0, 0.0) == 0.0
    assert _compute_gap(3.0, 4.0) == 0.25
    assert _compute_gap(0.0, 1.0) == 1.0
    assert _compute_gap(0.25, 0.5) == 0.5
    assert _compute_gap(5.0, 4.0) == 0.0


def test_density_lower_bound_by_hand() -> None:
    cur = _electives(("A", 3, ("a", "b")), ("B", 2, ("b", "c")))
    courses, masks = list(cur.courses), [0b011, 0b110]
    # a costs 3/2 (only A), b costs min(3/2, 2/2), c costs 2/2.
    assert _fractional_density_lb(0b111, courses, masks, [0, 1]) == 3.5
    # Only skills still uncovered count in the denominator.
    assert _fractional_density_lb(0b001, courses, masks, [0, 1]) == 3.0
    assert _fractional_density_lb(0, courses, masks, [0, 1]) == 0.0
    assert _fractional_density_lb(0b111, courses, masks, [0]) == math.inf


@pytest.mark.parametrize(("recommend", "algorithm"), RECOMMENDERS)
@pytest.mark.parametrize("target", [set(), {"", "  "}, {"unknown"}])
def test_empty_or_uncoverable_target_needs_no_course(
    recommend: Recommender, algorithm: str, target: set[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    clock = _use_clock(monkeypatch, 0.25)
    res = recommend(_electives(("E", 3, ("ml",))), target)
    assert (res.status, res.selected_courses, res.total_credits) == ("optimal", (), 0)
    assert (res.lb, res.ub, res.gap) == (0.0, 0.0, 0.0)
    assert res.covered_skills == frozenset()
    assert res.uncoverable_skills == {s for s in target if s.strip()}
    assert res.algorithm == algorithm
    assert res.lp_bound == (0.0 if algorithm == "ilp" else None)
    if algorithm != "ilp":  # here the ILP passes on the running time of its greedy step
        assert res.runtime_ms == (clock.now - 100.0) * 1000.0


@pytest.mark.parametrize(("recommend", "algorithm"), RECOMMENDERS)
def test_result_metadata_when_the_bound_is_tight(
    recommend: Recommender, algorithm: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    clock = _use_clock(monkeypatch, 0.25)
    res = recommend(_electives(("A", 2, ("x",)), ("B", 3, ("y",))), {"x", "y"})
    assert (res.status, set(res.selected_courses), res.total_credits) == ("optimal", {"A", "B"}, 5)
    assert (res.lb, res.ub, res.gap) == (5.0, 5.0, 0.0)
    assert res.algorithm == algorithm
    assert res.runtime_ms == (clock.now - 100.0) * 1000.0
    if algorithm == "ilp":
        assert (res.lp_bound, res.nodes_explored) == (5.0, 1)


@pytest.mark.parametrize(("recommend", "algorithm"), RECOMMENDERS)
def test_duplicate_and_padded_skills_count_once(recommend: Recommender, algorithm: str) -> None:
    # "DUP" lists one skill three times. Counted as three skills it would look cheaper than "OK".
    cur = _electives(("DUP", 5, ("ml", "ml", "ml")), ("OK", 4, ("ml",)))
    res = recommend(cur, {"ml", " ml "})
    assert (res.selected_courses, res.total_credits) == (("OK",), 4)
    assert res.covered_skills == {"ml"}


@pytest.mark.parametrize(("recommend", "algorithm"), RECOMMENDERS)
def test_core_courses_count_only_when_asked(recommend: Recommender, algorithm: str) -> None:
    cur = Curriculum(
        name="Pool",
        institution="T",
        courses=(
            Course(code="PASSED", name="PASSED", credits=2, skills=("git",)),
            Course(code="CORE", name="CORE", credits=1, skills=("ml", "sql")),
            Course(code="ELEC", name="ELEC", credits=3, elective_group="G", skills=("ml",)),
        ),
    )
    default = recommend(cur, {"git", "ml", "sql"}, passed={"PASSED", "NOT_IN_CURRICULUM"})
    assert (default.selected_courses, default.total_credits) == (("ELEC",), 3)
    assert (default.covered_skills, default.uncoverable_skills) == ({"git", "ml"}, {"sql"})

    everything = recommend(cur, {"git", "ml", "sql"}, passed={"PASSED"}, electives_only=False)
    assert (everything.selected_courses, everything.total_credits) == (("CORE",), 1)
    assert (everything.covered_skills, everything.uncoverable_skills) == ({"git", "ml", "sql"}, set())

    # No elective teaches "sql", so the inner greedy start must also look at core courses.
    core_only = recommend(cur, {"sql"}, electives_only=False)
    assert (core_only.selected_courses, core_only.total_credits) == (("CORE",), 1)


def test_greedy_tie_breaking_is_ratio_then_credits_then_code() -> None:
    # Same ratio 2: the course with fewer credits goes first although it covers less.
    by_credits = _electives(("A_WIDE", 4, ("x", "y")), ("Z_SMALL", 2, ("x",)))
    assert recommend_electives_greedy(by_credits, {"x", "y"}).selected_courses == ("Z_SMALL", "A_WIDE")
    # Same ratio and credits: smallest code, whatever the order in the curriculum.
    by_code = _electives(("C", 2, ("x",)), ("A", 2, ("x",)), ("B", 2, ("x",)))
    assert recommend_electives_greedy(by_code, {"x"}).selected_courses == ("A",)


def test_greedy_reports_feasible_with_a_gap_when_its_bound_is_not_tight() -> None:
    cur = _electives(("BIG", 5, ("a", "b", "c")), ("AB", 4, ("a", "b")), ("CD", 4, ("c", "d")))
    res = recommend_electives_greedy(cur, {"a", "b", "c", "d"})
    assert res.selected_courses == ("BIG", "CD")
    # Density bound: 5/3 + 5/3 + 5/3 + 2 = 7, while the greedy cover costs 9.
    assert (res.status, res.lb, res.ub) == ("feasible", 7.0, 9.0)
    assert res.gap == pytest.approx(2 / 9)


def _affine_plane() -> Curriculum:
    """Nine courses (points) and twelve skills (lines) of the affine plane of order 3, one credit each.

    Each skill is taught by three courses and each course teaches four skills, so the fractional bound
    is 3. A cover meets every line, and the smallest such set of points has 5 (Jamison 1977).
    """
    points = list(itertools.product(range(3), repeat=2))
    lines = [
        line
        for line in itertools.combinations(points, 3)
        if all(sum(p[axis] for p in line) % 3 == 0 for axis in (0, 1))
    ]
    assert len(lines) == 12
    return _electives(
        *(
            (f"P{x}{y}", 1, tuple(f"L{i:02d}" for i, line in enumerate(lines) if (x, y) in line))
            for x, y in points
        )
    )


def test_affine_plane_has_a_large_integrality_gap(monkeypatch: pytest.MonkeyPatch) -> None:
    cur = _affine_plane()
    target = {s for c in cur.courses for s in c.skills}
    clock = _use_clock(monkeypatch, 0.25)
    exact = recommend_electives_exact(cur, target)
    assert (exact.algorithm, exact.runtime_ms) == ("exact_bnb", (clock.now - 100.0) * 1000.0)
    monkeypatch.undo()
    integer = recommend_electives_ilp(cur, target)
    assert integer.lp_bound == 3.0
    for res in (exact, integer):
        assert (res.status, res.lb, res.ub, res.gap) == ("optimal", 5.0, 5.0, 0.0)
        assert res.total_credits == 5 and _covers(cur, res)


def test_exact_search_looks_at_the_clock_only_every_256_nodes(monkeypatch: pytest.MonkeyPatch) -> None:
    # A tiny search finishes and proves optimality even if the deadline has long passed.
    small = _affine_plane()
    _use_clock(monkeypatch, 1000.0)
    done = recommend_electives_exact(small, {s for c in small.courses for s in c.skills})
    assert (done.status, done.total_credits) == ("optimal", 5)

    # A larger one stops, and must still return a real cover and a valid interval around the optimum.
    rng = random.Random(2)
    skills = [f"s{k}" for k in range(40)]
    big = _electives(
        *((f"E{i}", rng.randint(2, 5), tuple(s for s in skills if rng.random() < 0.08)) for i in range(60))
    )
    opt = _solve_cpsat_cover(big, set(skills))
    res = recommend_electives_exact(big, set(skills))
    assert res.status == "feasible"
    assert res.ub == res.total_credits and _covers(big, res)
    assert 0.0 < res.lb <= opt <= res.ub
    assert res.gap == pytest.approx((res.ub - res.lb) / res.ub)

    monkeypatch.undo()
    full = recommend_electives_exact(big, set(skills), time_limit_s=60.0)
    assert (full.status, full.total_credits) == ("optimal", opt)


def test_ilp_timeout_keeps_the_greedy_cover_and_a_proved_bound(monkeypatch: pytest.MonkeyPatch) -> None:
    # Relaxation 6.5, optimum 8, greedy 9.
    cur = _electives(
        ("E0", 2, ("s1", "s4")),
        ("E1", 3, ("s2", "s3", "s5")),
        ("E2", 4, ("s0", "s3", "s4", "s5")),
        ("E3", 4, ("s0", "s1", "s2")),
    )
    target = {f"s{i}" for i in range(6)}
    solved = recommend_electives_ilp(cur, target)
    assert (solved.status, solved.total_credits, solved.lp_bound) == ("optimal", 8, 6.5)
    assert set(solved.selected_courses) == {"E2", "E3"}

    stopped = recommend_electives_ilp(cur, target, time_limit_s=0.0)
    assert (stopped.status, stopped.lb, stopped.ub, stopped.total_credits) == ("feasible", 7.0, 9.0, 9)
    assert stopped.gap == pytest.approx(2 / 9)
    assert (stopped.lp_bound, stopped.nodes_explored) == (6.5, 1)
    assert _covers(cur, stopped)

    # The limit is five seconds by default: clock reads are 100, 101.8, 103.6 and then 105.4.
    _use_clock(monkeypatch, 1.8)
    assert recommend_electives_ilp(cur, target).status == "feasible"


def _brute_force_cover(weights: Sequence[int], rows: Sequence[Sequence[int]]) -> int:
    return min(
        sum(w for c, w in enumerate(weights) if mask >> c & 1)
        for mask in range(1 << len(weights))
        if all(any(mask >> c & 1 for c in row) for row in rows)
    )


def test_ilp_from_the_worst_start_matches_brute_force_and_lp_duality() -> None:
    """Starting from "take everything" the search must find the optimum itself, not inherit it."""
    rng = random.Random(11)
    branched = 0
    for _ in range(250):
        m = rng.randint(1, 8)
        weights = [rng.randint(1, 6) for _ in range(m)]
        rows = [sorted(rng.sample(range(m), min(m, rng.randint(2, 3)))) for _ in range(rng.randint(1, 12))]
        res = solve_cover_ilp(weights, rows, incumbent=range(m))
        opt = _brute_force_cover(weights, rows)
        assert (res.cost, res.lower_bound, res.timed_out) == (opt, opt, False)
        assert sum(weights[c] for c in res.selected) == opt
        assert all(set(row) & set(res.selected) for row in rows)
        branched += res.nodes > 1

        # Primal feasible, dual feasible and equal values prove the relaxation optimal.
        lp = solve_cover_lp(weights, rows)
        assert lp.value == res.lp_value
        assert len(lp.x) == m and len(lp.y) == len(rows)
        assert min(lp.x) >= 0 and min(lp.y) >= 0
        assert all(sum(lp.x[c] for c in row) >= 1 for row in rows)
        assert all(sum(y for y, row in zip(lp.y, rows) if c in row) <= w for c, w in enumerate(weights))
        assert sum(w * x for w, x in zip(weights, lp.x)) == sum(lp.y) == lp.value
    assert branched > 10


def test_ilp_charges_for_the_columns_already_fixed() -> None:
    # Optimum {1, 3} = 9. A search that miscounts the cost of fixed columns settles for {0, 3} = 10.
    res = solve_cover_ilp([5, 4, 6, 5], [[0, 2, 3], [2, 3], [0, 1, 2], [0, 1, 3]], incumbent=range(4))
    assert (set(res.selected), res.cost, res.lower_bound) == ({1, 3}, 9, 9)


def test_ilp_prunes_nodes_that_cannot_beat_the_incumbent() -> None:
    ring = [[i, (i + 1) % 5] for i in range(5)]
    # ceil(5/2) = 3 already equals the incumbent, so the root is enough.
    assert solve_cover_ilp([1] * 5, ring, incumbent=(0, 2, 4)).nodes == 1
    # From a bad start: the root and its first child give 3, and the other child is dropped unopened.
    assert solve_cover_ilp([1] * 5, ring, incumbent=range(5)).nodes == 2
    # Nothing to cover: the empty set is optimal.
    empty = solve_cover_ilp([4], [], incumbent=(0,))
    assert (empty.selected, empty.cost, empty.lower_bound, empty.lp_value) == ((), 0, 0, 0)


def test_lp_rejects_a_row_without_columns() -> None:
    with pytest.raises(ValueError, match="^Có kỹ năng không học phần nào phủ được.$"):
        solve_cover_lp([1, 2], [[0], []])


def test_missing_prerequisites_order_and_shared_ancestors() -> None:
    # Listed from last to first, so the curriculum order is the reverse of a valid study order.
    chain = Curriculum(
        name="Reverse",
        institution="T",
        courses=(
            Course(code="D", name="D", credits=1, prereqs=("C",)),
            Course(code="C", name="C", credits=1, prereqs=("B",)),
            Course(code="B", name="B", credits=1, prereqs=("A", "NOT_IN_CURRICULUM")),
            Course(code="A", name="A", credits=1),
        ),
    )
    assert missing_prerequisites(chain, {"D"}) == ["A", "B", "C"]
    assert set(missing_prerequisites(chain, {"D", "B"})) == {"A", "C"}
    assert missing_prerequisites(chain, {"D"}, passed={"B"}) == ["C"]
    assert missing_prerequisites(chain, {"A", "NOT_IN_CURRICULUM"}) == []

    # 40 stacked diamonds have 2**40 paths; each course must be visited once.
    layers = 40
    courses = [Course(code="T0", name="T0", credits=1)]
    for i in range(layers):
        courses += [
            Course(code=f"L{i}", name="L", credits=1, prereqs=(f"T{i}",)),
            Course(code=f"R{i}", name="R", credits=1, prereqs=(f"T{i}",)),
            Course(code=f"T{i + 1}", name="T", credits=1, prereqs=(f"L{i}", f"R{i}")),
        ]
    stacked = Curriculum(name="Diamonds", institution="T", courses=tuple(courses))
    assert len(missing_prerequisites(stacked, {f"T{layers}"})) == 3 * layers


def test_rank_failure_risks_orders_courses_and_counts_baseline() -> None:
    cur = Curriculum(
        name="RiskChain",
        institution="Test",
        courses=(
            Course(code="A", name="A", credits=3),
            Course(code="B", name="B", credits=3, prereqs=("A",)),
            Course(code="C", name="C", credits=3, prereqs=("B",)),
        ),
    )
    constraints = ScheduleConstraints(max_courses=1, max_credits=3, use_parity=False)
    baseline = schedule_branch_and_bound(cur, constraints)
    result = rank_failure_risks(cur, baseline, constraints)

    assert result.total_courses == sum(map(len, baseline.semesters)) == 3
    assert [(i.code, i.shifted_count) for i in result.items] == [("A", 2), ("B", 1), ("C", 0)]
    assert result.delayed_courses == 3
    assert result.max_delay >= 1
    assert {item.code for item in result.items} == {"A", "B", "C"}
    assert [item.delay_semesters for item in result.items] == sorted(
        (item.delay_semesters for item in result.items), reverse=True
    )
    assert all(item.delay_semesters >= 1 for item in result.items)


def test_rank_failure_risks_excludes_passed_courses_and_uses_stable_ties() -> None:
    cur = Curriculum(
        name="RiskTie",
        institution="Test",
        courses=(
            Course(code="B", name="B", credits=3),
            Course(code="A", name="A", credits=3),
        ),
    )
    constraints = ScheduleConstraints(max_courses=1, max_credits=3, use_parity=False)
    baseline = schedule_branch_and_bound(cur, constraints)
    result = rank_failure_risks(cur, baseline, constraints, passed={"B"}, algorithm="list_heuristic")

    assert result.total_courses == 1
    assert [item.code for item in result.items] == ["A"]


def test_rank_failure_risks_descending_ties_and_mixed_delays() -> None:
    cur = Curriculum(
        name="Ties",
        institution="Test",
        courses=(
            Course(code="A", name="A", credits=3, parity="odd"),
            Course(code="B", name="B", credits=3, parity="odd"),
            Course(code="C", name="C", credits=3),
            Course(code="D", name="D", credits=3),
        ),
    )
    constraints = ScheduleConstraints(max_courses=4, min_term_for_course={"C": 2})
    baseline = schedule_branch_and_bound(cur, constraints)
    ranking = rank_failure_risks(cur, baseline, constraints)
    assert [(i.code, i.delay_semesters, i.earliest_term) for i in ranking.items] == [
        ("A", 1, 1), ("B", 1, 1), ("C", 1, 2), ("D", 0, 1),
    ]
    assert (ranking.delayed_courses, ranking.total_courses, ranking.max_delay) == (3, 4, 1)
    assert all(i.impact.new_schedule.algorithm == "list_heuristic" for i in ranking.items)

    empty = rank_failure_risks(cur, baseline, constraints, passed={"A", "B", "C", "D"})
    assert empty.items == ()
    assert (empty.total_courses, empty.delayed_courses, empty.max_delay) == (0, 0, 0)
