from __future__ import annotations

import math
from itertools import combinations
from pathlib import Path

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from curripath_core import (
    Course,
    Curriculum,
    ElectiveGroup,
    ScheduleConstraints,
    distribution_quantile,
    load_curriculum_csv,
    on_time_probability,
    schedule_branch_and_bound,
    schedule_list_heuristic,
    simulate_mdp_monte_carlo,
    solve_mdp_exact,
)
from curripath_core.models import Parity

DATA = Path(__file__).resolve().parents[2] / "data"


def _cur(*courses: Course, groups: tuple[ElectiveGroup, ...] = ()) -> Curriculum:
    return Curriculum(name="T", institution="VJU", courses=courses, elective_groups=groups)


def _c(code: str, *prereqs: str, credits: int = 3, parity: Parity = "any", coreqs: tuple[str, ...] = ()) -> Course:
    return Course(code=code, name=code, credits=credits, prereqs=prereqs, coreqs=coreqs, parity=parity)


@st.composite
def small_problems(draw: st.DrawFn) -> tuple[Curriculum, ScheduleConstraints, dict[str, float]]:
    n = draw(st.integers(1, 6))
    parity: st.SearchStrategy[Parity] = st.sampled_from(("any", "any", "odd", "even"))
    courses = []
    for v in range(n):
        earlier = [f"C{u}" for u in range(v)]
        links = draw(st.lists(st.sampled_from(("none", "none", "pre", "co")), min_size=v, max_size=v))
        courses.append(
            Course(
                code=f"C{v}",
                name=f"C{v}",
                credits=draw(st.integers(1, 4)),
                prereqs=tuple(u for u, kind in zip(earlier, links) if kind == "pre"),
                coreqs=tuple(u for u, kind in zip(earlier, links) if kind == "co"),
                parity=draw(parity),
            )
        )
    limits = ScheduleConstraints(
        max_courses=draw(st.integers(1, 3)),
        max_credits=draw(st.integers(4, 9)),
        start_term_parity=draw(st.sampled_from(("odd", "even"))),
    )
    probs = {c.code: draw(st.sampled_from((0.0, 0.1, 0.3, 0.5, 0.8))) for c in courses}
    return _cur(*courses), limits, probs


def _value_iteration(cur: Curriculum, limits: ScheduleConstraints, probs: dict[str, float]) -> float:
    """Independent oracle: plain value iteration over every state and every feasible action."""
    cmap = cur.course_map()
    codes = list(cmap)
    states = [frozenset(s) for r in range(len(codes) + 1) for s in combinations(codes, r)]
    full = frozenset(codes)
    moves: dict[tuple[frozenset[str], str], list[list[tuple[float, frozenset[str]]]]] = {}
    for s in states:
        for now in ("odd", "even"):
            options = []
            for r in range(len(codes) + 1):
                for a in combinations(sorted(full - s), r):
                    if (
                        len(a) <= (limits.max_courses or 99)
                        and sum(cmap[c].credits for c in a) <= (limits.max_credits or 99)
                        and all(cmap[c].parity in ("any", now) for c in a)
                        and all(set(cmap[c].prereqs) <= s and set(cmap[c].coreqs) <= s | set(a) for c in a)
                    ):
                        options.append(
                            [
                                (
                                    math.prod(1 - probs[c] if c in won else probs[c] for c in a),
                                    s | set(won),
                                )
                                for k in range(len(a) + 1)
                                for won in combinations(a, k)
                            ]
                        )
            moves[s, now] = options
    value = {key: 0.0 for key in moves}
    for _ in range(3000):
        new = {
            (s, now): 0.0
            if s == full
            else 1 + min(sum(p * value[t, "even" if now == "odd" else "odd"] for p, t in o) for o in options)
            for (s, now), options in moves.items()
        }
        change = max(abs(new[k] - value[k]) for k in new)
        value = new
        if change < 1e-11:
            break
    return value[frozenset(), limits.start_term_parity]


# --- closed-form cases ---


@pytest.mark.parametrize("p", [0.0, 0.1, 0.5, 0.9])
def test_single_course_is_geometric(p: float) -> None:
    res = solve_mdp_exact(_cur(_c("A")), ScheduleConstraints(max_courses=1), {"A": p})
    assert res.expected_semesters == pytest.approx(1 / (1 - p))
    assert res.first_action == ("A",)


def test_single_course_offered_every_other_semester() -> None:
    """Each failure costs two semesters: E = 1 + 2p/(1-p), plus one if the first semester is the wrong one."""
    cur = _cur(_c("A", parity="odd"))
    p = 0.25
    in_season = solve_mdp_exact(cur, ScheduleConstraints(start_term_parity="odd"), {"A": p})
    assert in_season.expected_semesters == pytest.approx(1 + 2 * p / (1 - p))
    waiting = solve_mdp_exact(cur, ScheduleConstraints(start_term_parity="even"), {"A": p})
    assert waiting.expected_semesters == pytest.approx(2 + 2 * p / (1 - p))
    assert waiting.first_action == ()


def test_two_parallel_courses_are_the_maximum_of_two_geometrics() -> None:
    p, q = 0.2, 0.6
    res = solve_mdp_exact(_cur(_c("A"), _c("B")), ScheduleConstraints(max_courses=2), {"A": p, "B": q})
    assert res.expected_semesters == pytest.approx(1 / (1 - p) + 1 / (1 - q) - 1 / (1 - p * q))


def test_chain_adds_up_and_unknown_courses_use_the_default() -> None:
    cur = _cur(_c("A"), _c("B", "A"), _c("C", "B"))
    res = solve_mdp_exact(cur, ScheduleConstraints(max_courses=3), {"B": 0.5}, default_fail_prob=0.2)
    assert res.expected_semesters == pytest.approx(1.25 + 2 + 1.25)
    assert res.policy[frozenset({"A"}), "odd"] == ("B",)
    after_a = solve_mdp_exact(cur, ScheduleConstraints(max_courses=3), {"B": 0.5}, 0.2, passed={"A"})
    assert after_a.expected_semesters == pytest.approx(2 + 1.25)


def test_optimal_policy_can_beat_the_list_heuristic() -> None:
    """One course a semester is a sum of geometrics whatever the order; with two, the choice matters."""
    cur = _cur(_c("A"), _c("B"), _c("R"))
    limits = ScheduleConstraints(max_courses=2)
    probs = {"R": 0.9}
    exact = solve_mdp_exact(cur, limits, probs)
    assert "R" in exact.first_action  # the risky course must start at once
    listed = simulate_mdp_monte_carlo(cur, limits, probs, runs=4000)
    assert listed.ci_low > exact.expected_semesters


# --- properties ---


@settings(max_examples=60, deadline=None)
@given(small_problems())
def test_property_without_failures_equals_the_deterministic_optimum(
    problem: tuple[Curriculum, ScheduleConstraints, dict[str, float]],
) -> None:
    cur, limits, _ = problem
    plan = schedule_branch_and_bound(cur, limits)
    assert plan.status == "optimal"
    assert solve_mdp_exact(cur, limits).expected_semesters == pytest.approx(plan.total_semesters)
    heuristic = schedule_list_heuristic(cur, limits)
    sim = simulate_mdp_monte_carlo(cur, limits, runs=2)
    assert sim.distribution == ((heuristic.total_semesters, 1.0),)
    assert sim.ci_low == sim.ci_high == sim.no_failure_semesters


@settings(max_examples=25, deadline=None)
@given(small_problems().filter(lambda t: len(t[0].courses) <= 4))
def test_property_matches_independent_value_iteration(
    problem: tuple[Curriculum, ScheduleConstraints, dict[str, float]],
) -> None:
    cur, limits, probs = problem
    assert solve_mdp_exact(cur, limits, probs).expected_semesters == pytest.approx(
        _value_iteration(cur, limits, probs), abs=1e-6
    )


@settings(max_examples=100, deadline=None)
@given(small_problems(), st.data())
def test_property_higher_failure_risk_never_shortens_the_expectation(
    problem: tuple[Curriculum, ScheduleConstraints, dict[str, float]], data: st.DataObject
) -> None:
    cur, limits, probs = problem
    riskier = {c: data.draw(st.floats(p, 0.95), label=c) for c, p in probs.items()}
    low = solve_mdp_exact(cur, limits, probs).expected_semesters
    high = solve_mdp_exact(cur, limits, riskier).expected_semesters
    assert high >= low - 1e-9


@settings(max_examples=60, deadline=None)
@given(small_problems(), st.data())
def test_property_passing_more_courses_never_increases_remaining_expectation(
    problem: tuple[Curriculum, ScheduleConstraints, dict[str, float]], data: st.DataObject
) -> None:
    cur, limits, probs = problem
    all_codes = [c.code for c in cur.courses]
    # Any prerequisite-closed subset can already be passed; passing a superset cannot worsen V(S).
    passed = set(data.draw(st.sets(st.sampled_from(all_codes), max_size=len(all_codes))))
    cmap = cur.course_map()
    changed = True
    while changed:
        changed = False
        for code in list(passed):
            for req in cmap[code].prereqs:
                if req not in passed:
                    passed.add(req)
                    changed = True
    full_exp = solve_mdp_exact(cur, limits, probs).expected_semesters
    rem_exp = solve_mdp_exact(cur, limits, probs, passed=passed).expected_semesters
    assert rem_exp <= full_exp + 1e-9


# --- Monte Carlo ---


def _diamond() -> tuple[Curriculum, ScheduleConstraints, dict[str, float]]:
    cur = _cur(
        _c("A"), _c("B", "A"), _c("C", "A", parity="even"), _c("D", "B", "C"), _c("L", "A", coreqs=("B",)), _c("E")
    )
    return cur, ScheduleConstraints(max_courses=2), {"A": 0.3, "B": 0.4, "C": 0.2, "D": 0.1, "L": 0.25}


def test_monte_carlo_converges_to_the_exact_value() -> None:
    cur, limits, probs = _diamond()
    exact = solve_mdp_exact(cur, limits, probs)
    errors = []
    for runs in (200, 20_000):
        sim = simulate_mdp_monte_carlo(cur, limits, probs, runs=runs, policy=exact.policy)
        assert sim.policy == "mdp_exact"
        # Four standard errors: with a fixed seed this is a regression test, not a coin toss.
        assert abs(sim.expected_semesters - exact.expected_semesters) < 4 * sim.std_dev / math.sqrt(runs)
        errors.append(sim.ci_high - sim.ci_low)
    assert errors[1] < errors[0] / 5  # the interval shrinks like 1/sqrt(N), here by about 10


def test_monte_carlo_is_reproducible_and_well_formed() -> None:
    cur, limits, probs = _diamond()
    first = simulate_mdp_monte_carlo(cur, limits, probs, seed=7)
    again = simulate_mdp_monte_carlo(cur, limits, probs, seed=7)
    other = simulate_mdp_monte_carlo(cur, limits, probs, seed=8)
    assert first.runs == 1000
    assert first.distribution == again.distribution != other.distribution
    assert sum(p for _, p in first.distribution) == pytest.approx(1)
    assert sum(h * p for h, p in first.distribution) == pytest.approx(first.expected_semesters)
    assert first.ci_low < first.expected_semesters < first.ci_high
    assert min(h for h, _ in first.distribution) >= solve_mdp_exact(cur, limits).expected_semesters
    assert first.no_failure_semesters <= first.p50_semesters <= first.p90_semesters
    assert 0.0 <= first.on_time_probability <= 1.0
    assert first.on_time_probability == pytest.approx(
        on_time_probability(first.distribution, first.no_failure_semesters)
    )


def test_distribution_quantile_and_on_time_helpers() -> None:
    dist = ((3, 0.2), (4, 0.5), (5, 0.3))
    assert distribution_quantile(dist, 0.2) == 3
    assert distribution_quantile(dist, 0.5) == 4
    assert distribution_quantile(dist, 0.9) == 5
    # Unordered input and slight rounding shortfall at q = 1.0 still return the tail term.
    assert distribution_quantile(((5, 0.29), (3, 0.2), (4, 0.5)), 1.0) == 5
    assert on_time_probability(dist, 4) == pytest.approx(0.7)
    with pytest.raises(ValueError, match="rỗng"):
        distribution_quantile((), 0.5)
    for bad_q in (0.0, -0.5, 1.01, float("nan")):
        with pytest.raises(ValueError, match=r"\(0, 1\]"):
            distribution_quantile(dist, bad_q)


@pytest.mark.parametrize("name", ["vju_cse", "hust_it1"])
def test_monte_carlo_on_real_curricula(name: str) -> None:
    cur = load_curriculum_csv((DATA / f"{name}.csv").read_text("utf-8"), name=name)
    limits = ScheduleConstraints(max_courses=7, max_credits=22)
    plan = schedule_list_heuristic(cur, limits)
    calm = simulate_mdp_monte_carlo(cur, limits, runs=5)
    assert calm.distribution == ((plan.total_semesters, 1.0),)
    risky = simulate_mdp_monte_carlo(cur, limits, default_fail_prob=0.15, runs=200)
    assert risky.no_failure_semesters == plan.total_semesters
    assert risky.ci_low > plan.total_semesters


# --- model limits and errors ---


def test_electives_default_to_the_shortest_plan_and_can_be_given() -> None:
    long = Course(code="X2", name="X2", credits=3, prereqs=("X1",), elective_group="G")
    cur = _cur(_c("X1"), Course(code="Y", name="Y", credits=3, elective_group="G"), long, groups=(ElectiveGroup("G", 1),))
    limits = ScheduleConstraints(max_courses=2)
    assert solve_mdp_exact(cur, limits).courses == ("X1", "Y")
    assert solve_mdp_exact(cur, limits, courses=["X1", "X2"]).expected_semesters == pytest.approx(2)


def test_nothing_left_to_study() -> None:
    cur = _cur(_c("A"))
    limits = ScheduleConstraints()
    assert solve_mdp_exact(cur, limits, passed={"A"}).expected_semesters == 0
    assert simulate_mdp_monte_carlo(cur, limits, passed={"A"}, runs=2).distribution == ((0, 1.0),)


def test_invalid_input_is_rejected() -> None:
    cur = _cur(_c("A"), _c("B", "A"))
    free = ScheduleConstraints()
    for bad in (1.0, -0.1, float("nan")):
        with pytest.raises(ValueError, match=r"\[0, 1\)"):
            solve_mdp_exact(cur, free, {"A": bad})
        with pytest.raises(ValueError, match=r"\[0, 1\)"):
            simulate_mdp_monte_carlo(cur, free, default_fail_prob=bad)
    with pytest.raises(ValueError, match="không thuộc"):
        solve_mdp_exact(cur, free, {"Z": 0.1})
    with pytest.raises(ValueError, match="không thuộc"):
        solve_mdp_exact(cur, free, courses=["Z"])
    with pytest.raises(ValueError, match="thiếu điều kiện của B: A"):
        solve_mdp_exact(cur, free, courses=["B"])
    with pytest.raises(ValueError, match="sớm nhất"):
        solve_mdp_exact(cur, ScheduleConstraints(min_term_for_course={"A": 2}))
    with pytest.raises(ValueError, match=">= 1"):
        solve_mdp_exact(cur, ScheduleConstraints(max_courses=0), courses=["A"])
    with pytest.raises(ValueError, match="vượt giới hạn"):
        solve_mdp_exact(cur, ScheduleConstraints(max_credits=2), courses=["A"])
    for call in (solve_mdp_exact, simulate_mdp_monte_carlo):
        with pytest.raises(ValueError):
            call(cur, ScheduleConstraints(max_credits=2))
    with pytest.raises(ValueError, match="ít nhất 2"):
        simulate_mdp_monte_carlo(cur, free, runs=1)
    with pytest.raises(ValueError, match="không khớp"):
        simulate_mdp_monte_carlo(cur, free, policy={})
    with pytest.raises(ValueError, match="quá gần 1"):
        simulate_mdp_monte_carlo(cur, free, {"A": 1 - 1e-12})


def test_exact_solver_size_limit() -> None:
    limits = ScheduleConstraints(max_courses=4)
    solve_mdp_exact(_cur(*(_c(f"C{i}", *([f"C{i - 1}"] if i else [])) for i in range(12))), limits, default_fail_prob=0.1)
    with pytest.raises(ValueError, match="tối đa 12 môn"):
        solve_mdp_exact(_cur(*(_c(f"C{i}") for i in range(13))), limits)
