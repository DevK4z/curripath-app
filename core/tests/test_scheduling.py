from __future__ import annotations

import itertools
import math
import random
from dataclasses import replace

import networkx as nx
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from ortools.sat.python import cp_model

from curripath_core.models import (
    Course,
    Curriculum,
    ElectiveGroup,
    ScheduleConstraints,
)
from curripath_core.scheduling import (
    _closure_under_deps,
    _elective_group_specs,
    _iter_elective_selections,
    is_intree_forest,
    is_outtree_forest,
    schedule_branch_and_bound,
    schedule_coffman_graham,
    schedule_hu,
    schedule_list_heuristic,
    schedule_unbounded,
)


def _solve_cpsat_unit(n: int, edges: list[tuple[int, int]], k: int) -> int:
    """Reference OR-Tools CP-SAT oracle for P | prec, p_j=1 | C_max."""
    model = cp_model.CpModel()
    terms = [model.new_int_var(1, n, f"t_{i}") for i in range(n)]
    cmax = model.new_int_var(1, n, "cmax")
    for i in range(n):
        model.add(terms[i] <= cmax)
    for u, v in edges:
        model.add(terms[u] < terms[v])
    for t in range(1, n + 1):
        in_t = []
        for i in range(n):
            b = model.new_bool_var(f"x_{i}_{t}")
            model.add(terms[i] == t).only_enforce_if(b)
            model.add(terms[i] != t).only_enforce_if(b.Not())
            in_t.append(b)
        model.add(sum(in_t) <= k)
    model.minimize(cmax)
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 5.0
    status = solver.solve(model)
    assert status == cp_model.OPTIMAL
    return int(solver.value(cmax))


def _make_unit_curriculum(n: int, edges: list[tuple[int, int]]) -> Curriculum:
    prereqs: dict[int, list[str]] = {i: [] for i in range(n)}
    for u, v in edges:
        prereqs[v].append(f"C{u}")
    courses = tuple(
        Course(code=f"C{i}", name=f"Course {i}", credits=3, prereqs=tuple(prereqs[i]))
        for i in range(n)
    )
    return Curriculum(name="UnitDAG", institution="Test", courses=courses)


def _needing(cur: Curriculum, code: str, constraints: ScheduleConstraints) -> set[str]:
    """`code` and every course that depends on it, directly or not."""
    found = {code}
    while True:
        more = {
            c.code
            for c in cur.courses
            if found & set(c.prereqs + (c.coreqs if constraints.use_coreqs else ()))
        } - found
        if not more:
            return found
        found |= more


def _meets_quotas(cur: Curriculum, needed_anyway: set[str], taken: set[str]) -> bool:
    """Exactly m_j courses, or at least R_j credits; `needed_anyway` may push a group past m_j."""
    for g in cur.elective_groups:
        members = [c for c in cur.courses if c.elective_group == g.group_id]
        if g.required_credits is not None:
            if sum(c.credits for c in members if c.code in taken) < g.required_credits:
                return False
        elif sum(c.code in taken for c in members) != max(
            g.required_count, sum(c.code in needed_anyway for c in members)
        ):
            return False
    return True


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
            assert len(sem) <= constraints.max_courses
        if constraints.max_credits is not None:
            assert sum(cmap[c].credits for c in sem) <= constraints.max_credits
        term_parity = (
            constraints.start_term_parity
            if t_idx % 2 == 1
            else ("even" if constraints.start_term_parity == "odd" else "odd")
        )
        for code in sem:
            assert code not in passed_set
            assert code not in term_of
            if constraints.use_parity and cmap[code].parity != "any":
                assert cmap[code].parity == term_parity
            if code in constraints.min_term_for_course:
                assert t_idx >= constraints.min_term_for_course[code]
            term_of[code] = t_idx

    # All mandatory and forced courses scheduled
    for c in cur.courses:
        if c.code in passed_set:
            continue
        if c.elective_group is None or c.code in constraints.forced_courses:
            assert c.code in term_of

    # Exactly m_j courses per group; more only when they were passed, forced or pulled in by those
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
        if g.required_credits is not None:
            assert sum(cmap[c].credits for c in members & (passed_set | set(term_of))) >= g.required_credits
            continue
        taken_in_group = len(members & (passed_set | set(term_of)))
        assert taken_in_group == max(g.required_count, len(members & (passed_set | needed_anyway)))

    # With quotas in credits there is no spare course: dropping one (and those that need it) breaks a quota
    if any(g.required_credits is not None for g in cur.elective_groups):
        for code in set(term_of) - needed_anyway:
            assert not _meets_quotas(
                cur, passed_set | needed_anyway, (passed_set | set(term_of)) - _needing(cur, code, constraints)
            )

    # Precedence & corequisite constraints
    for code, t in term_of.items():
        for pre in cmap[code].prereqs:
            if pre not in passed_set:
                assert pre in term_of and term_of[pre] < t
        if constraints.use_coreqs:
            for co in cmap[code].coreqs:
                if co not in passed_set:
                    assert co in term_of and term_of[co] <= t


def test_unbounded_dp_and_hu_in_out_trees() -> None:
    # In-tree: 0->2, 1->2, 2->4, 3->4
    in_edges = [(0, 2), (1, 2), (2, 4), (3, 4)]
    nodes = [f"C{i}" for i in range(5)]
    str_in = [(f"C{u}", f"C{v}") for u, v in in_edges]
    assert is_intree_forest(nodes, str_in)
    assert not is_outtree_forest(nodes, str_in)

    cur = _make_unit_curriculum(5, in_edges)
    dp_res = schedule_unbounded(cur)
    assert dp_res.status == "optimal"
    assert dp_res.total_semesters == 3

    hu_res = schedule_hu(cur, max_courses=2)
    assert hu_res.status == "optimal"
    assert hu_res.total_semesters == _solve_cpsat_unit(5, in_edges, 2)

    # Out-tree (reversed): 4->2, 4->3, 2->0, 2->1
    out_edges = [(4, 2), (4, 3), (2, 0), (2, 1)]
    str_out = [(f"C{u}", f"C{v}") for u, v in out_edges]
    assert is_outtree_forest(nodes, str_out)
    cur_out = _make_unit_curriculum(5, out_edges)
    hu_out = schedule_hu(cur_out, max_courses=2)
    assert hu_out.status == "optimal"
    assert hu_out.total_semesters == _solve_cpsat_unit(5, out_edges, 2)
    _assert_valid_schedule(cur_out, hu_out.semesters, ScheduleConstraints(max_courses=2))


def test_full_constraints_parity_coreqs_credits_and_simultaneous_electives() -> None:
    """F3 + Review Focus #4: parity, coreqs, credits, and partial passed elective group."""
    cur = Curriculum(
        name="Full",
        institution="VJU",
        courses=(
            Course(code="A", name="A", credits=3, parity="odd"),
            Course(code="B", name="B", credits=3, prereqs=("A",), parity="even"),
            Course(code="C", name="C", credits=3, coreqs=("B",), parity="any"),
            Course(code="E1", name="E1", credits=4, prereqs=("A",), parity="odd", elective_group="G1"),
            Course(code="E2", name="E2", credits=3, prereqs=("B",), parity="any", elective_group="G1"),
            Course(code="E3", name="E3", credits=3, parity="even", elective_group="G1"),
        ),
        elective_groups=(ElectiveGroup(group_id="G1", required_count=2),),
    )
    constraints = ScheduleConstraints(max_courses=2, max_credits=6, start_term_parity="odd")
    res = schedule_branch_and_bound(cur, constraints, passed={"E1"})
    assert res.status == "optimal"
    # Passed E1 satisfies 1 of 2 in G1, so only 1 more elective is needed (E3 in term 2 even, alongside B? B+E3=6 credits, C in term 3!)
    _assert_valid_schedule(cur, res.semesters, constraints, passed={"E1"})
    flat = [c for sem in res.semesters for c in sem]
    assert "E1" not in flat
    assert ("E2" in flat) ^ ("E3" in flat) or len({"E2", "E3"} & set(flat)) >= 1


def test_infeasible_credit_or_parity_or_group_constraints() -> None:
    """Review Focus #2: single course > max_credits or impossible elective quota returns infeasible."""
    cur = Curriculum(
        name="Infeasible",
        institution="X",
        courses=(Course(code="BIG", name="Big", credits=10),),
    )
    res_bb = schedule_branch_and_bound(cur, ScheduleConstraints(max_credits=6))
    res_heur = schedule_list_heuristic(cur, ScheduleConstraints(max_credits=6))
    assert res_bb.status == "infeasible"
    assert res_heur.status == "infeasible"

    cur_bad_group = Curriculum(
        name="BadGroup",
        institution="X",
        courses=(Course(code="E1", name="E1", credits=3, elective_group="G1"),),
        elective_groups=(ElectiveGroup(group_id="G1", required_count=2),),
    )
    assert schedule_branch_and_bound(cur_bad_group, ScheduleConstraints(max_courses=2)).status == "infeasible"


@st.composite
def _small_dag(draw: st.DrawFn) -> tuple[int, list[tuple[int, int]], int]:
    n = draw(st.integers(min_value=2, max_value=10))
    edges: list[tuple[int, int]] = []
    for i in range(n):
        for j in range(i + 1, n):
            if draw(st.floats(min_value=0.0, max_value=1.0)) < 0.35:
                edges.append((i, j))
    k = draw(st.integers(min_value=1, max_value=4))
    return n, edges, k


@settings(max_examples=40, deadline=None)
@given(_small_dag())
def test_property_scheduling_optimality_graham_and_cg_m2(case: tuple[int, list[tuple[int, int]], int]) -> None:
    """M2 Invariants #4 & #5: B&B matches CP-SAT, list <= (2 - 1/k) OPT, CG optimal at k=2."""
    n, edges, k = case
    cur = _make_unit_curriculum(n, edges)
    constraints = ScheduleConstraints(max_courses=k)

    bb = schedule_branch_and_bound(cur, constraints, time_limit_s=5.0)
    assert bb.status == "optimal"
    assert bb.ub == bb.total_semesters
    assert bb.lb <= bb.total_semesters
    assert bb.gap == 0.0
    _assert_valid_schedule(cur, bb.semesters, constraints)

    opt = _solve_cpsat_unit(n, edges, k)
    assert bb.total_semesters == opt

    heur = schedule_list_heuristic(cur, constraints)
    _assert_valid_schedule(cur, heur.semesters, constraints)
    # Graham (1966) bound: H_list <= (2 - 1/k) * OPT
    assert heur.total_semesters <= math.floor((2 - 1 / k) * opt + 1e-9)

    if k == 2:
        cg = schedule_coffman_graham(cur, max_courses=2)
        _assert_valid_schedule(cur, cg.semesters, constraints)
        assert cg.total_semesters == opt


@settings(max_examples=150, deadline=None)
@given(_small_dag())
def test_property_unbounded_dp_is_the_longest_path(case: tuple[int, list[tuple[int, int]], int]) -> None:
    """T2: with k = L = infinity, T* is the longest path and sigma(v) the longest path ending at v."""
    n, edges, _k = case
    cur = _make_unit_curriculum(n, edges)
    graph = nx.DiGraph()
    graph.add_nodes_from(range(n))
    graph.add_edges_from(edges)

    result = schedule_unbounded(cur)
    assert result.status == "optimal"
    assert result.total_semesters == nx.dag_longest_path_length(graph) + 1
    assert result.lb == result.ub == result.total_semesters and result.gap == 0.0
    _assert_valid_schedule(cur, result.semesters, ScheduleConstraints())

    term_of = {code: t for t, sem in enumerate(result.semesters, start=1) for code in sem}
    for v in range(n):
        ending_at_v = graph.subgraph(nx.ancestors(graph, v) | {v})
        assert term_of[f"C{v}"] == nx.dag_longest_path_length(ending_at_v) + 1


@st.composite
def _random_forest(draw: st.DrawFn) -> tuple[int, list[tuple[int, int]], int, bool]:
    n = draw(st.integers(min_value=2, max_value=14))
    is_in = draw(st.booleans())
    edges: list[tuple[int, int]] = []
    for i in range(n - 1):
        if draw(st.floats(min_value=0.0, max_value=1.0)) < 0.75:
            parent = draw(st.integers(min_value=i + 1, max_value=n - 1))
            if is_in:
                edges.append((i, parent))
            else:
                edges.append((parent, i))
    k = draw(st.integers(min_value=1, max_value=4))
    return n, edges, k, is_in


@settings(max_examples=30, deadline=None)
@given(_random_forest())
def test_property_hu_optimal_on_random_forests(case: tuple[int, list[tuple[int, int]], int, bool]) -> None:
    """T5: Hu matches exact CP-SAT on both in-tree and out-tree forests."""
    n, edges, k, _is_in = case
    cur = _make_unit_curriculum(n, edges)
    hu = schedule_hu(cur, max_courses=k)
    assert hu.status == "optimal"
    _assert_valid_schedule(cur, hu.semesters, ScheduleConstraints(max_courses=k))
    assert hu.total_semesters == _solve_cpsat_unit(n, edges, k)


def test_pure_bnb_k3_search_and_general_bnb_knapsack_and_coreq_sccs() -> None:
    """Exercise pure B&B search tree (k=3 non-forest), Coffman-Graham k=3, and general B&B credit packing."""
    # Classic k=3 non-forest where list heuristic can diverge from optimal and root_lb < ub
    # 12 nodes with diamond / cross dependencies
    edges = [
        (0, 4), (0, 5), (1, 4), (1, 6), (2, 5), (2, 7),
        (3, 8), (4, 9), (5, 9), (6, 10), (7, 10), (8, 11),
        (9, 11), (10, 11),
    ]
    cur = _make_unit_curriculum(12, edges)
    bb = schedule_branch_and_bound(cur, ScheduleConstraints(max_courses=3), time_limit_s=5.0)
    assert bb.status == "optimal"
    assert bb.total_semesters == _solve_cpsat_unit(12, edges, 3)

    cg3 = schedule_coffman_graham(cur, max_courses=3)
    _assert_valid_schedule(cur, cg3.semesters, ScheduleConstraints(max_courses=3))

    # Non-forest should raise ValueError in Hu
    with pytest.raises(ValueError):
        schedule_hu(cur, max_courses=3)

    # Pure unit B&B where list heuristic is suboptimal (k=3):
    # Chain of length 4 (0->1->2->3) plus 5 parallel roots (4..8) where 4,5 feed 9,10,11 (length 2 each)
    # and 6,7,8 are leaves with higher out_deg trap, ensuring root_lb < ub and deep search runs.
    trap_edges = [
        (0, 3), (0, 4), (0, 5),
        (1, 3), (1, 4), (1, 6),
        (2, 5), (2, 6),
        (7, 8), (8, 9),
        (3, 10), (4, 10), (5, 11), (6, 11), (10, 12), (11, 12),
    ]
    cur_trap = _make_unit_curriculum(13, trap_edges)
    bb_trap = schedule_branch_and_bound(cur_trap, ScheduleConstraints(max_courses=3), time_limit_s=5.0)
    assert bb_trap.status == "optimal"
    assert bb_trap.total_semesters == _solve_cpsat_unit(13, trap_edges, 3)
    _assert_valid_schedule(cur_trap, bb_trap.semesters, ScheduleConstraints(max_courses=3))

    # K_{4,4,4} layered complete bipartite DAG (12 nodes, k=3): root_lb=4 < OPT=6 -> exercises full IDA* search
    k444_edges = [(i, j) for i in range(4) for j in range(4, 8)] + [
        (i, j) for i in range(4, 8) for j in range(8, 12)
    ]
    cur_k444 = _make_unit_curriculum(12, k444_edges)
    bb_k444 = schedule_branch_and_bound(cur_k444, ScheduleConstraints(max_courses=3), time_limit_s=5.0)
    assert bb_k444.status == "optimal"
    assert bb_k444.total_semesters == 6
    assert bb_k444.total_semesters == _solve_cpsat_unit(12, k444_edges, 3)
    assert bb_k444.nodes_explored > 1

    # General B&B credit-packing trap: 6 independent courses with credits [4, 3, 3, 2, 2, 2] (sum=16, L=8)
    # Optimal packing into 2 terms of 8 credits: {4,2,2} and {3,3,2}.
    # Greedy descending credits picks {4,3} (7cr), then {3,2,2} (7cr), then {2} -> 3 terms!
    # General B&B MUST find 2 terms (optimal)!
    knap_cur = Curriculum(
        name="Knapsack",
        institution="T",
        courses=(
            Course(code="K1", name="K1", credits=4),
            Course(code="K2", name="K2", credits=3),
            Course(code="K3", name="K3", credits=3),
            Course(code="K4", name="K4", credits=2),
            Course(code="K5", name="K5", credits=2),
            Course(code="K6", name="K6", credits=2),
        ),
    )
    knap_c = ScheduleConstraints(max_credits=8)
    heur_k = schedule_list_heuristic(knap_cur, knap_c)
    bb_k = schedule_branch_and_bound(knap_cur, knap_c, time_limit_s=5.0)
    assert heur_k.total_semesters == 3
    assert bb_k.status == "optimal"
    assert bb_k.total_semesters == 2
    _assert_valid_schedule(knap_cur, bb_k.semesters, knap_c)

    # Mutual coreq SCC with conflicting parity -> infeasible
    cur_conflict = Curriculum(
        name="CoConflict",
        institution="T",
        courses=(
            Course(code="X", name="X", credits=3, coreqs=("Y",), parity="odd"),
            Course(code="Y", name="Y", credits=3, coreqs=("X",), parity="even"),
        ),
    )
    assert schedule_branch_and_bound(cur_conflict, ScheduleConstraints(max_courses=3)).status == "infeasible"

    # Mutual coreq SCC with compatible parity -> scheduled together
    cur_co = Curriculum(
        name="CoOK",
        institution="T",
        courses=(
            Course(code="X", name="X", credits=3, coreqs=("Y",), parity="odd"),
            Course(code="Y", name="Y", credits=2, coreqs=("X",), parity="any"),
            Course(code="Z", name="Z", credits=3, prereqs=("X",), parity="even"),
        ),
    )
    co_res = schedule_branch_and_bound(cur_co, ScheduleConstraints(max_courses=2, max_credits=6))
    assert co_res.status == "optimal"
    assert set(co_res.semesters[0]) == {"X", "Y"}
    assert co_res.semesters[1] == ("Z",)

    # Empty remaining courses & invalid max_courses=0
    assert schedule_unbounded(cur_co, passed={"X", "Y", "Z"}).total_semesters == 0
    assert schedule_branch_and_bound(cur_co, ScheduleConstraints(max_courses=2), passed={"X", "Y", "Z"}).total_semesters == 0
    assert schedule_branch_and_bound(cur_co, ScheduleConstraints(max_courses=0)).status == "infeasible"
    assert schedule_list_heuristic(cur_co, ScheduleConstraints(max_credits=0)).status == "infeasible"


def test_review_regression_min_term_parity_and_wide_term_no_false_optimality() -> None:
    """Regression for review #1 (no false optimal under subset cap) & #3 (min_term parity deadlock)."""
    # #3: single odd-only course with min_term=2 under odd start -> valid in term 3 (odd)!
    cur_min = Curriculum(
        name="MinTermParity",
        institution="T",
        courses=(Course(code="X", name="OddOnly", credits=3, parity="odd"),),
    )
    c_min = ScheduleConstraints(
        max_courses=2,
        start_term_parity="odd",
        min_term_for_course={"X": 2},
        use_parity=True,
    )
    h_min = schedule_list_heuristic(cur_min, c_min)
    b_min = schedule_branch_and_bound(cur_min, c_min)
    assert h_min.status == "optimal"
    assert h_min.total_semesters == 3
    assert h_min.semesters == ((), (), ("X",))
    assert b_min.status == "optimal"
    assert b_min.total_semesters == 3
    assert b_min.semesters == ((), (), ("X",))

    # #1: wide term (>128 maximal subsets) must NEVER falsely certify optimal with LB > true OPT (5)
    courses_wide = [Course(code=f"P{i}", name=f"P{i}", credits=2) for i in range(14)] + [
        Course(code="Z1a", name="Z1a", credits=2),
        Course(code="Z1b", name="Z1b", credits=2),
        Course(code="Z2", name="Z2", credits=2, prereqs=("Z1a", "Z1b")),
        Course(code="Q0", name="Q0", credits=12, parity="odd"),
        Course(code="Q1", name="Q1", credits=2, prereqs=("Q0",), parity="odd"),
        Course(code="Q2", name="Q2", credits=2, prereqs=("Q1",), parity="odd"),
    ]
    cur_wide = Curriculum(name="WideTerm", institution="T", courses=tuple(courses_wide))
    c_wide = ScheduleConstraints(max_courses=10, max_credits=20, start_term_parity="odd", use_parity=True)
    res_wide = schedule_branch_and_bound(cur_wide, c_wide, time_limit_s=1.0)
    assert res_wide.status in ("optimal", "feasible")
    # Admissible LB must NEVER exceed true optimum (5)!
    assert res_wide.lb <= 5
    if res_wide.status == "optimal":
        assert res_wide.total_semesters == 5
        assert res_wide.gap == 0.0
    else:
        assert res_wide.lb < res_wide.total_semesters


def _elective_example() -> Curriculum:
    return Curriculum(
        name="Electives",
        institution="T",
        courses=(
            Course(code="M", name="M", credits=3),
            Course(code="A", name="A", credits=3, elective_group="G"),
            Course(code="B", name="B", credits=3, elective_group="G"),
            Course(code="C", name="C", credits=3, prereqs=("B",), elective_group="G"),
        ),
        elective_groups=(ElectiveGroup(group_id="G", required_count=1),),
    )


@pytest.mark.parametrize("k", [None, 2, 4])
@pytest.mark.parametrize("credits", [None, 22])
@pytest.mark.parametrize("solve", [schedule_branch_and_bound, schedule_list_heuristic])
def test_forced_electives_are_never_dropped(solve, k, credits) -> None:  # type: ignore[no-untyped-def]
    """The unit-time shortcut used to re-choose electives and lose the forced ones."""
    cur = _elective_example()
    c = ScheduleConstraints(max_courses=k, max_credits=credits, forced_courses=frozenset({"A", "B"}))
    res = solve(cur, c)
    _assert_valid_schedule(cur, res.semesters, c)
    assert res.warning is not None and "G có 2 môn (yêu cầu 1)" in res.warning


def test_elective_groups_take_exactly_the_required_number() -> None:
    cur = _elective_example()
    for res in (
        schedule_branch_and_bound(cur, ScheduleConstraints(max_courses=2)),
        schedule_list_heuristic(cur, ScheduleConstraints(max_courses=2)),
        schedule_unbounded(cur),
        schedule_coffman_graham(cur, max_courses=2),
        schedule_hu(cur, max_courses=2),
    ):
        _assert_valid_schedule(cur, res.semesters, ScheduleConstraints())
        assert res.warning is None

    # C needs B, so taking C alone is impossible: with A gone, only {B} has exactly one course.
    no_a = replace(cur, courses=tuple(c for c in cur.courses if c.code != "A"))
    flat = {x for sem in schedule_branch_and_bound(no_a, ScheduleConstraints()).semesters for x in sem}
    assert flat == {"M", "B"}

    # Every choice in H pulls in X of group G, whose quota is 0: no set has exactly m_j courses.
    impossible = Curriculum(
        name="Impossible",
        institution="T",
        courses=(
            Course(code="X", name="X", credits=3, elective_group="G"),
            Course(code="Y", name="Y", credits=3, prereqs=("X",), elective_group="H"),
        ),
        elective_groups=(ElectiveGroup("G", 0), ElectiveGroup("H", 1)),
    )
    for solve in (schedule_branch_and_bound, schedule_list_heuristic):
        res = solve(impossible, ScheduleConstraints(max_courses=3))
        assert res.status == "infeasible"
        assert "không có cách chọn nào" in res.stop_reason.lower()
    assert schedule_unbounded(impossible).status == "infeasible"


def test_hu_and_coffman_graham_claim_optimality_only_when_the_course_set_is_fixed() -> None:
    """Both fix the electives first, so another choice may be shorter: no unproved "optimal"."""
    # Choosing P (depth 1) or Q gives the same size; with a chain the bound is met, so it is optimal.
    free = Curriculum(
        name="Free",
        institution="T",
        courses=(
            Course(code="R1", name="R1", credits=3),
            Course(code="R2", name="R2", credits=3, prereqs=("R1",)),
            Course(code="R3", name="R3", credits=3, prereqs=("R1",)),
            Course(code="P", name="P", credits=3, prereqs=("R1",), elective_group="G"),
            Course(code="Q", name="Q", credits=3, prereqs=("R2",), elective_group="G"),
        ),
        elective_groups=(ElectiveGroup("G", 1),),
    )
    res = schedule_coffman_graham(free, max_courses=2)
    exact = schedule_branch_and_bound(free, ScheduleConstraints(max_courses=2))
    assert res.total_semesters == exact.total_semesters == 3
    assert res.status == "feasible" and res.lb == 2
    assert schedule_coffman_graham(free, max_courses=2, passed={"P"}).status == "optimal"


def _solve_cpsat_full(
    cur: Curriculum, c: ScheduleConstraints, passed: frozenset[str], horizon: int
) -> int | None:
    """CP-SAT on the full model of the assignment: R, Q, k, L, parity and the elective quotas."""
    model = cp_model.CpModel()
    courses = [x for x in cur.courses if x.code not in passed]
    x = {(a.code, t): model.new_bool_var(f"{a.code}_{t}") for a in courses for t in range(1, horizon + 1)}
    taken = {a.code: sum(x[a.code, t] for t in range(1, horizon + 1)) for a in courses}
    last = model.new_int_var(0, horizon, "last")
    for a in courses:
        model.add(taken[a.code] <= 1)
        if a.elective_group is None:
            model.add(taken[a.code] == 1)
        for t in range(1, horizon + 1):
            model.add(last >= t).only_enforce_if(x[a.code, t])
            parity = c.start_term_parity if t % 2 else ("even" if c.start_term_parity == "odd" else "odd")
            if c.use_parity and a.parity not in ("any", parity):
                model.add(x[a.code, t] == 0)
            for p in a.prereqs:
                if p not in passed:
                    model.add(sum(x[p, u] for u in range(1, t)) >= x[a.code, t])
            for q in a.coreqs:
                if q not in passed:
                    model.add(sum(x[q, u] for u in range(1, t + 1)) >= x[a.code, t])
    for t in range(1, horizon + 1):
        if c.max_courses is not None:
            model.add(sum(x[a.code, t] for a in courses) <= c.max_courses)
        if c.max_credits is not None:
            model.add(sum(a.credits * x[a.code, t] for a in courses) <= c.max_credits)
    for g in cur.elective_groups:
        members = [a for a in cur.courses if a.elective_group == g.group_id]
        if g.required_credits is not None:
            have = sum(a.credits for a in members if a.code in passed)
            model.add(have + sum(a.credits * taken[a.code] for a in members if a.code not in passed) >= g.required_credits)
            continue
        done = sum(1 for a in members if a.code in passed)
        model.add(sum(taken[a.code] for a in members if a.code not in passed) == max(0, g.required_count - done))
    model.minimize(last)
    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    status = solver.solve(model)
    assert status in (cp_model.OPTIMAL, cp_model.INFEASIBLE)
    return int(solver.value(last)) if status == cp_model.OPTIMAL else None


@pytest.mark.parametrize("quota", ["courses", "credits", "mixed"])
def test_full_model_matches_cpsat(quota: str) -> None:
    """F3 end to end: every constraint at once, electives chosen together with the schedule."""
    rng = random.Random(20261212)
    feasible = infeasible = 0
    for _ in range(250):
        n = rng.randint(4, 9)
        courses: list[Course] = []
        for i in range(n):
            earlier = [f"C{j}" for j in range(i)]
            pre = tuple(p for p in earlier if rng.random() < 0.2)
            courses.append(
                Course(
                    code=f"C{i}",
                    name=f"C{i}",
                    credits=rng.randint(1, 5),
                    prereqs=pre,
                    coreqs=tuple(p for p in earlier if p not in pre and rng.random() < 0.1),
                    parity=rng.choice(["any", "any", "odd", "even"]),
                    elective_group=rng.choice([None, None, "G", "H"]),
                    recommended_term=rng.choice([None, 1, 2, 3, 4, 5]),
                )
            )
        # A mandatory course that needs an elective fixes that elective, whatever the quota says.
        group_of = {c.code: c.elective_group for c in courses}
        courses = [
            replace(
                c,
                prereqs=tuple(p for p in c.prereqs if c.elective_group or not group_of[p]),
                coreqs=tuple(p for p in c.coreqs if c.elective_group or not group_of[p]),
            )
            for c in courses
        ]
        sizes = {g: sum(c.elective_group == g for c in courses) for g in ("G", "H")}
        cur = Curriculum(
            name="Random",
            institution="T",
            courses=tuple(courses),
            elective_groups=tuple(
                ElectiveGroup(g, rng.randint(0, m))
                if quota == "courses" or (quota == "mixed" and g == "G")
                else ElectiveGroup(
                    g, 0, required_credits=rng.randint(0, sum(c.credits for c in courses if c.elective_group == g))
                )
                for g, m in sizes.items()
                if m
            ),
        )
        c = ScheduleConstraints(
            max_courses=rng.choice([None, 1, 2, 3]),
            max_credits=rng.choice([None, 4, 6, 8]),
            start_term_parity=rng.choice(["odd", "even"]),
        )
        expected = _solve_cpsat_full(cur, c, frozenset(), horizon=2 * n + 2)
        res = schedule_branch_and_bound(cur, c)
        heur = schedule_list_heuristic(cur, c)
        if expected is None:
            infeasible += 1
            assert res.status == "infeasible", (cur, c)
            assert heur.status == "infeasible"
            continue
        feasible += 1
        assert (res.status, res.total_semesters) == ("optimal", expected), (cur, c)
        _assert_valid_schedule(cur, res.semesters, c)
        if heur.status != "infeasible":
            _assert_valid_schedule(cur, heur.semesters, c)
            assert heur.lb <= expected <= heur.total_semesters
    assert feasible > 150 and infeasible > 5


@pytest.mark.parametrize("by_credits", [False, True])
def test_heavy_courses_and_interchangeable_electives_match_cpsat(by_credits: bool) -> None:
    """Larger cases shaped like real curricula: a thesis-size course, tight credit limits, similar electives."""
    rng = random.Random(7)
    for _ in range(60):
        n = rng.randint(10, 15)
        courses = [
            Course(
                code=f"C{i}",
                name=f"C{i}",
                credits=rng.choice([2, 2, 3, 3, 4, 10]),
                prereqs=tuple(f"C{j}" for j in range(i) if j < 7 and rng.random() < 0.12),
                parity=rng.choice(["any", "any", "any", "odd"]),
                elective_group="G" if i >= 7 else None,
            )
            for i in range(n)
        ]
        group = ElectiveGroup("G", rng.randint(2, n - 7))
        if by_credits:
            offered = sum(c.credits for c in courses if c.elective_group)
            group = ElectiveGroup("G", 0, required_credits=rng.randint(4, max(4, offered - 3)))
        cur = Curriculum("Heavy", "T", tuple(courses), (group,))
        c = ScheduleConstraints(max_courses=rng.choice([2, 3, 4]), max_credits=rng.choice([10, 12, 14]))
        expected = _solve_cpsat_full(cur, c, frozenset(), horizon=2 * n + 2)
        res = schedule_branch_and_bound(cur, c)
        assert (res.status, res.total_semesters) == ("optimal", expected), (cur, c)
        _assert_valid_schedule(cur, res.semesters, c)


def test_interchangeable_electives_keep_their_own_earliest_semester() -> None:
    """E1 and E2 look alike, but E1 may only be taken from semester 3 on: E2 must still be considered."""
    cur = Curriculum(
        "Alike",
        "T",
        tuple(Course(c, c, 3, elective_group="G") for c in ("E1", "E2")),
        (ElectiveGroup("G", 1),),
    )
    res = schedule_branch_and_bound(cur, ScheduleConstraints(min_term_for_course={"E1": 3}))
    assert res.status == "optimal" and res.semesters == (("E2",),)


def test_a_light_term_next_to_the_thesis_is_found() -> None:
    """15 courses, 5 a semester, 14 credits: 3 semesters only if the thesis goes with the four 1-credit courses."""
    cur = Curriculum(
        "Thesis",
        "T",
        (
            Course("TH", "Thesis", 10, prereqs=("B0",)),
            *(Course(f"L{i}", "Light", 1) for i in range(4)),
            *(Course(f"B{i}", "Base", 2 if i % 2 else 3) for i in range(10)),
        ),
    )
    res = schedule_branch_and_bound(cur, ScheduleConstraints(max_courses=5, max_credits=14))
    assert (res.status, res.total_semesters) == ("optimal", 3)
    late = next(s for s in res.semesters if "TH" in s)
    assert set(late) == {"TH", "L0", "L1", "L2", "L3"}


def test_equally_short_schedules_follow_the_standard_plan() -> None:
    """The thesis needs one course only, yet belongs at the end; the number of semesters stays minimal."""
    cur = Curriculum(
        "Plan",
        "T",
        (
            Course("A", "A", 3, recommended_term=1),
            Course("TH", "Thesis", 10, prereqs=("A",), recommended_term=8),
            *(Course(f"B{i}", "Base", 3) for i in range(8)),
        ),
    )
    c = ScheduleConstraints(max_courses=3, max_credits=16)
    for solve in (schedule_list_heuristic, schedule_branch_and_bound):
        res = solve(cur, c)
        assert res.total_semesters == 4
        assert "A" in res.semesters[0] and "TH" in res.semesters[-1]
        _assert_valid_schedule(cur, res.semesters, c)


@st.composite
def _elective_choices(draw: st.DrawFn) -> tuple[Curriculum, frozenset[str], frozenset[str]]:
    n = draw(st.integers(2, 8))
    courses = []
    for i in range(n):
        links = draw(st.lists(st.sampled_from(("", "", "", "pre", "co")), min_size=i, max_size=i))
        courses.append(
            Course(
                f"C{i}",
                f"C{i}",
                draw(st.integers(1, 4)),
                prereqs=tuple(f"C{j}" for j, kind in enumerate(links) if kind == "pre"),
                coreqs=tuple(f"C{j}" for j, kind in enumerate(links) if kind == "co"),
                elective_group=draw(st.sampled_from((None, "G", "G", "H"))),
            )
        )
    groups = []
    for gid in ("G", "H"):
        members = [c.credits for c in courses if c.elective_group == gid]
        if gid == "H" and draw(st.booleans()):
            groups.append(ElectiveGroup(gid, draw(st.integers(0, len(members)))))
        else:
            groups.append(ElectiveGroup(gid, 0, required_credits=draw(st.integers(0, sum(members)))))
    codes = st.frozensets(st.sampled_from([c.code for c in courses]), max_size=2)
    return Curriculum("T", "T", tuple(courses), tuple(groups)), draw(codes), draw(codes)


@settings(max_examples=250, deadline=None)
@given(_elective_choices())
def test_property_selections_are_exactly_the_minimal_ones(
    case: tuple[Curriculum, frozenset[str], frozenset[str]],
) -> None:
    """Against all subsets: each minimal choice once, up to swaps of courses that look the same."""
    cur, passed, forced = case
    cmap = cur.course_map()
    seeds = {c.code for c in cur.courses if c.elective_group is None or c.code in forced} - passed
    mandatory = _closure_under_deps(cmap, seeds, passed, use_coreqs=True)
    specs, error = _elective_group_specs(cur, passed, mandatory)
    found = [] if error else list(_iter_elective_selections(cur, passed, mandatory, specs, True))

    base = set(passed | mandatory)
    free = [c.code for c in cur.courses if c.code not in base]
    valid = []
    for size in range(len(free) + 1):
        for extra in itertools.combinations(free, size):
            taken = base | set(extra)
            closed = all(set(cmap[x].prereqs + cmap[x].coreqs) <= taken for x in taken - passed)
            if closed and _meets_quotas(cur, base, taken):
                valid.append(frozenset(taken - passed))
    minimal = {v for v in valid if not any(w < v for w in valid)}

    needed = {d for c in cur.courses for d in c.prereqs + c.coreqs}

    def shape(selection: frozenset[str]) -> object:
        return sorted(
            x
            if x in needed
            else repr((cmap[x].elective_group, cmap[x].credits, *(sorted(set(d) - passed) for d in (cmap[x].prereqs, cmap[x].coreqs))))
            for x in selection
        )

    got = [frozenset(f) for f in found]
    assert set(got) <= minimal
    assert sorted(map(shape, got), key=repr) == sorted(
        (list(t) for t in {tuple(shape(m)) for m in minimal}), key=repr  # type: ignore[arg-type]
    )


def test_a_group_counted_in_credits() -> None:
    """21 credits out of 2- and 3-credit courses: seven courses, or eight with three light ones."""
    electives = tuple(Course(f"E{i}", f"E{i}", 3 if i < 8 else 2, elective_group="G") for i in range(12))
    group = ElectiveGroup("G", 0, required_credits=21)
    cur = Curriculum("Credits", "T", (Course("M", "M", 3), *electives), (group,))
    c = ScheduleConstraints(max_courses=4)
    for res in (
        schedule_branch_and_bound(cur, c),
        schedule_list_heuristic(cur, c),
        schedule_unbounded(cur),
        schedule_coffman_graham(cur, max_courses=4),
        schedule_hu(cur, max_courses=4),
    ):
        _assert_valid_schedule(cur, res.semesters, ScheduleConstraints())
        assert res.warning is None
    best = schedule_branch_and_bound(cur, c)
    assert (best.status, best.total_semesters) == ("optimal", 2)  # M and seven courses of 3 credits

    # Passed courses count with their credits; a course that no longer fits a semester does not.
    passed = {f"E{i}" for i in range(6)}
    rest = schedule_branch_and_bound(cur, c, passed=passed)
    _assert_valid_schedule(cur, rest.semesters, c, passed)
    assert sum(cur.course_map()[x].credits for sem in rest.semesters for x in sem) == 6
    small = schedule_branch_and_bound(cur, ScheduleConstraints(max_credits=2), passed={"M"})
    assert small.status == "infeasible" and "21 tín chỉ" in small.stop_reason

    # Forcing too much is allowed, with a warning; rounding up to a whole course is not a surplus.
    forced = ScheduleConstraints(forced_courses=frozenset(f"E{i}" for i in range(8)))
    over = schedule_branch_and_bound(cur, forced)
    assert over.warning is not None and "G có 24 TC (yêu cầu 21 TC)" in over.warning
    odd = replace(cur, elective_groups=(replace(group, required_credits=20),), courses=cur.courses[:9])
    assert schedule_branch_and_bound(odd, c).warning is None
