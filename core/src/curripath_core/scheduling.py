from __future__ import annotations

import itertools
import math
import random
import time
from collections import deque
from dataclasses import dataclass, replace
from typing import AbstractSet, Callable, Iterator, Mapping, Sequence

from .graph import (
    CycleError,
    dag_reduction_bitset,
    find_cycle,
    find_mixed_cycle,
    tarjan_scc,
    topo_sort_kahn,
)
from .models import (
    Course,
    Curriculum,
    Parity,
    ScheduleConstraints,
    ScheduleResult,
    SolveStatus,
    TermParity,
)


def _term_parity(term: int, start_parity: TermParity) -> TermParity:
    if term % 2 == 1:
        return start_parity
    return "even" if start_parity == "odd" else "odd"


def _compute_gap(lb: int, ub: int | None) -> float | None:
    if ub is None:
        return None
    if ub == 0:
        return 0.0
    return max(0.0, (ub - lb) / max(1e-9, float(abs(ub))))


def _empty_result(algorithm: str, t0: float, stop_reason: str = "no_remaining_courses") -> ScheduleResult:
    return ScheduleResult(
        status="optimal",
        semesters=(),
        total_semesters=0,
        lb=0,
        ub=0,
        gap=0.0,
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm=algorithm,
        stop_reason=stop_reason,
    )


def _infeasible_result(algorithm: str, t0: float, reason: str, nodes: int = 0) -> ScheduleResult:
    return ScheduleResult(
        status="infeasible",
        semesters=(),
        total_semesters=0,
        lb=0,
        ub=None,
        gap=None,
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm=algorithm,
        stop_reason=reason,
        nodes_explored=nodes,
    )


def _active_edges(
    curriculum: Curriculum,
    active_codes: AbstractSet[str],
    include_coreqs: bool = False,
) -> tuple[list[tuple[str, str]], list[tuple[str, str]]]:
    strict: list[tuple[str, str]] = []
    weak: list[tuple[str, str]] = []
    cmap = curriculum.course_map()
    for code in active_codes:
        c = cmap[code]
        for p in c.prereqs:
            if p in active_codes:
                strict.append((p, code))
        if include_coreqs:
            for co in c.coreqs:
                if co in active_codes:
                    weak.append((co, code))
    return strict, weak


def _closure_under_deps(
    cmap: dict[str, Course],
    seeds: AbstractSet[str],
    passed: AbstractSet[str],
    use_coreqs: bool,
) -> set[str]:
    result: set[str] = set()
    queue: deque[str] = deque(c for c in seeds if c in cmap and c not in passed)
    while queue:
        code = queue.popleft()
        if code in result:
            continue
        result.add(code)
        course = cmap[code]
        for p in course.prereqs:
            if p in cmap and p not in passed and p not in result:
                queue.append(p)
        if use_coreqs:
            for co in course.coreqs:
                if co in cmap and co not in passed and co not in result:
                    queue.append(co)
    return result


def is_intree_forest(nodes: Sequence[str], edges: Sequence[tuple[str, str]]) -> bool:
    """Return True iff the directed graph is an acyclic forest with out-degree <= 1."""
    if find_cycle(nodes, edges) is not None:
        return False
    out_targets: dict[str, set[str]] = {u: set() for u in nodes}
    for u, v in edges:
        if u in out_targets and v in out_targets:
            out_targets[u].add(v)
            if len(out_targets[u]) > 1:
                return False
    return True


def is_outtree_forest(nodes: Sequence[str], edges: Sequence[tuple[str, str]]) -> bool:
    """Return True iff the directed graph is an acyclic forest with in-degree <= 1."""
    if find_cycle(nodes, edges) is not None:
        return False
    in_sources: dict[str, set[str]] = {u: set() for u in nodes}
    for u, v in edges:
        if u in in_sources and v in in_sources:
            in_sources[v].add(u)
            if len(in_sources[v]) > 1:
                return False
    return True


class _SelectionTimeout(Exception):
    """Raised when enumerating elective selections runs past its deadline."""


_NO_SELECTION = (
    "Không có cách chọn nào lấy đúng số môn (hoặc đủ số tín chỉ) yêu cầu của từng nhóm tự chọn "
    "(kể cả môn tiên quyết và song hành kéo theo)."
)


def _least_subset_sum(values: Sequence[int], needed: int) -> int:
    """Smallest sum of some of `values` that reaches `needed` (their total must reach it)."""
    sums = 1
    for value in values:
        sums |= sums << value
    enough = sums >> needed
    return needed + (enough & -enough).bit_length() - 1


@dataclass(frozen=True)
class _GroupNeed:
    """What a group still lacks: `needed` courses, or `needed` credits when `by_credits`."""

    group_id: str
    needed: int
    candidates: list[str]
    by_credits: bool = False

    def least(self, cmap: Mapping[str, Course]) -> tuple[list[int], int]:
        """(credits of as few and as cheap courses as any choice has, smallest total credits)."""
        cheapest = sorted(cmap[c].credits for c in self.candidates)
        if not self.by_credits:
            return cheapest[: self.needed], sum(cheapest[: self.needed])
        reached = itertools.accumulate(reversed(cheapest))
        fewest = 1 + sum(1 for _ in itertools.takewhile(lambda total: total < self.needed, reached))
        return cheapest[:fewest], _least_subset_sum(cheapest, self.needed)


def _elective_group_specs(
    curriculum: Curriculum,
    passed: AbstractSet[str],
    mandatory: AbstractSet[str],
    max_credits: int | None = None,
) -> tuple[list[_GroupNeed], str | None]:
    """Return (what each group below its quota still needs, error)."""
    specs: list[_GroupNeed] = []
    for g in curriculum.elective_groups:
        members = [c for c in curriculum.courses if c.elective_group == g.group_id]
        counted = [c for c in members if c.code in passed or c.code in mandatory]
        by_credits = g.required_credits is not None
        if g.required_credits is not None:
            needed = g.required_credits - sum(c.credits for c in counted)
        else:
            needed = g.required_count - len(counted)
        if needed <= 0:
            continue
        cands = [
            c.code
            for c in members
            if c.code not in passed
            and c.code not in mandatory
            and (max_credits is None or c.credits <= max_credits)
        ]
        cmap = curriculum.course_map()
        left = sum(cmap[c].credits for c in cands) if by_credits else len(cands)
        if left < needed:
            unit = "tín chỉ" if by_credits else "môn"
            return [], (
                f"Nhóm tự chọn {g.group_id} cần thêm {needed} {unit} nhưng chỉ còn {left} {unit} khả thi."
            )
        specs.append(_GroupNeed(g.group_id, needed, cands, by_credits))
    return specs, None


def _iter_elective_selections(
    curriculum: Curriculum,
    passed: AbstractSet[str],
    mandatory: AbstractSet[str],
    group_specs: Sequence[_GroupNeed],
    use_coreqs: bool,
    order: Callable[[str], tuple[int, int, str]] | None = None,
    deadline: float | None = None,
    min_terms: Mapping[str, int] | None = None,
    fewest_credits: bool = False,
) -> Iterator[set[str]]:
    """Yield the course sets C' that meet every quota without a spare course, once each.

    A group counted in courses gets exactly m_j of them. A group counted in credits gets at least R_j, and
    the set is minimal: no course outside `mandatory` can be dropped (with those that need it) while every
    quota still holds. A schedule stays valid when such courses are dropped, so an optimal one is not lost.

    Sets that differ only by swapping interchangeable courses (same group, credits, parity, conditions and
    earliest semester, and no course depends on them) have the same schedules: one of them is yielded.

    Each set contains `mandatory` and is closed under prerequisites (and corequisites). A group whose
    quota is already reached or passed by `passed` and `mandatory` gets no further course. Choosing a
    course pulls in its own unpassed prerequisites, and those count towards their groups too.
    The best course by `order` is tried first in each group, so the first set is the greedy one.
    `fewest_credits` keeps only the sets where each credit quota is exceeded as little as possible.
    """
    cmap = curriculum.course_map()
    declared = {g.group_id for g in curriculum.elective_groups}
    closures = {
        code: _closure_under_deps(cmap, {code}, passed, use_coreqs)
        for spec in group_specs
        for code in spec.candidates
    }
    credit_quota = {
        g.group_id: g.required_credits for g in curriculum.elective_groups if g.required_credits is not None
    }

    def default_order(code: str) -> tuple[int, int, str]:
        extra = closures[code] - mandatory
        credits = sum(cmap[x].credits for x in extra)
        # Towards a quota in credits, heavier courses mean fewer courses.
        return len(extra), -credits if cmap[code].elective_group in credit_quota else credits, code

    key = order or default_order
    sequence = [code for spec in group_specs for code in sorted(spec.candidates, key=key)]

    needed_by_others = {
        dep for c in curriculum.courses for dep in (*c.prereqs, *(c.coreqs if use_coreqs else ()))
    }

    def kind(code: str) -> object:
        if code in needed_by_others:
            return code
        c = cmap[code]
        return (
            c.elective_group,
            c.credits,
            c.parity,
            frozenset(c.prereqs) - passed,
            frozenset(c.coreqs) - passed if use_coreqs else None,
            (min_terms or {}).get(code, 1),
        )

    kinds = {code: kind(code) for code in sequence}

    def group_counts(codes: AbstractSet[str]) -> dict[str, int]:
        """What `codes` add to each group: courses, or credits where the quota is in credits."""
        counts: dict[str, int] = {}
        for code in codes:
            gid = cmap[code].elective_group
            if gid is not None and gid in declared:
                counts[gid] = counts.get(gid, 0) + (cmap[code].credits if gid in credit_quota else 1)
        return counts

    spare_allowed = {
        spec.group_id: spec.least(cmap)[1] - spec.needed for spec in group_specs if spec.by_credits
    }
    members = {
        gid: [c.code for c in curriculum.courses if c.elective_group == gid and c.code not in passed]
        for gid in credit_quota
    }

    def can_end_minimal(
        gid: str, need: int, selected: set[str], excluded: frozenset[str], skipped: frozenset[object]
    ) -> bool:
        """Necessary: some of the open courses reach the quota, and exceed it by less than the lightest
        course taken so far that nothing depends on. Otherwise that course is spare."""
        limits = [
            cmap[c].credits for c in members[gid] if c in selected and c not in mandatory and c not in needed_by_others
        ]
        if fewest_credits:
            limits.append(spare_allowed[gid] + 1)
        if need <= 0:
            return not limits or -need < min(limits)
        sums = 1
        for c in members[gid]:
            if c not in selected and c not in excluded and kinds.get(c) not in skipped:
                sums |= sums << cmap[c].credits
        sums >>= need
        return sums & ((1 << min(limits)) - 1) != 0 if limits else sums != 0

    def is_minimal(selected: set[str]) -> bool:
        total = group_counts(selected | (passed & set(cmap)))
        dependents: dict[str, list[str]] = {}
        for code in selected:
            for dep in (*cmap[code].prereqs, *(cmap[code].coreqs if use_coreqs else ())):
                dependents.setdefault(dep, []).append(code)
        for code in selected - mandatory:
            dropped, stack = {code}, [code]
            while stack:
                for other in dependents.get(stack.pop(), ()):
                    if other not in dropped:
                        dropped.add(other)
                        stack.append(other)
            if all(
                gid in credit_quota and total[gid] - lost >= credit_quota[gid]
                for gid, lost in group_counts(dropped).items()
            ):
                return False
        return True

    def extend(
        pos: int,
        selected: set[str],
        left: dict[str, int],
        excluded: frozenset[str],
        skipped: frozenset[object],
    ) -> Iterator[set[str]]:
        if deadline is not None and time.perf_counter() >= deadline:
            raise _SelectionTimeout
        # Once a credit quota is met, its other courses can only come in as conditions of later choices.
        while pos < len(sequence) and (
            sequence[pos] in selected
            or ((own := cmap[sequence[pos]].elective_group) in credit_quota and left[own or ""] <= 0)
        ):
            pos += 1
        if not all(
            can_end_minimal(gid, need, selected, excluded, skipped)
            for gid, need in left.items()
            if gid in credit_quota
        ):
            return
        if all(need <= 0 for need in left.values()):
            if not credit_quota or is_minimal(selected):
                yield selected
            return
        available = group_counts({c for c in sequence[pos:] if c not in selected})
        if any(available.get(gid, 0) < need for gid, need in left.items()):
            return

        code = sequence[pos]
        added = closures[code] - selected
        counts = group_counts(added)
        if (
            kinds[code] not in skipped
            and not (added & excluded)
            and all(gid in credit_quota or left.get(gid, 0) >= n for gid, n in counts.items())
        ):
            yield from extend(
                pos + 1,
                selected | added,
                {gid: need - counts.get(gid, 0) for gid, need in left.items()},
                excluded,
                skipped,
            )
        yield from extend(pos + 1, selected, left, excluded | {code}, skipped | {kinds[code]})

    yield from extend(
        0, set(mandatory), {spec.group_id: spec.needed for spec in group_specs}, frozenset(), frozenset()
    )


# Elective selections that branch and bound examines before it stops claiming optimality.
_MAX_SELECTIONS = 250


def _with_quota_warning(
    curriculum: Curriculum, passed: AbstractSet[str], res: ScheduleResult
) -> ScheduleResult:
    """Say so when required or forced courses push a group past its quota."""
    cmap = curriculum.course_map()
    scheduled = {code for sem in res.semesters for code in sem}
    over: list[str] = []
    for g in curriculum.elective_groups:
        members = {c.code for c in curriculum.courses if c.elective_group == g.group_id}
        taken = len(members & (scheduled | passed))
        if g.required_credits is not None:
            credits = sum(cmap[c].credits for c in members & (scheduled | passed))
            lightest = min((cmap[c].credits for c in members & scheduled), default=credits + 1)
            if credits - lightest >= g.required_credits:
                over.append(f"{g.group_id} có {credits} TC (yêu cầu {g.required_credits} TC)")
        elif taken > g.required_count and members & scheduled:
            over.append(f"{g.group_id} có {taken} môn (yêu cầu {g.required_count})")
    if not over:
        return res
    return replace(
        res,
        warning="Vượt yêu cầu của nhóm tự chọn do các môn bạn bắt buộc chọn hoặc môn tiên quyết kéo theo: "
        + "; ".join(over)
        + ".",
    )


@dataclass(frozen=True)
class _SimpleSelection:
    """C' for the textbook algorithms, which see prerequisites and k only."""

    active: list[str]
    min_depth: int
    min_size: int
    has_choice: bool


def _select_active_for_simple_sched(
    curriculum: Curriculum,
    passed: AbstractSet[str],
) -> _SimpleSelection:
    """Choose electives that meet every quota so that the longest prerequisite chain is shortest.

    The unbounded optimum of a closed set is its largest depth, so the first depth limit that admits a
    valid choice gives the optimum over all choices (docs/chung-minh.md, section 3).
    """
    cmap = curriculum.course_map()
    passed_set = set(passed) & set(cmap.keys())
    all_unpassed = [c.code for c in curriculum.courses if c.code not in passed_set]
    if not all_unpassed:
        return _SimpleSelection([], 0, 0, False)

    strict_all, _ = _active_edges(curriculum, set(all_unpassed), include_coreqs=False)
    depth: dict[str, int] = {}
    for code in topo_sort_kahn(all_unpassed, strict_all):
        depth[code] = 1 + max((depth[p] for p in cmap[code].prereqs if p in depth), default=0)

    seeds = {c.code for c in curriculum.courses if c.code not in passed_set and c.elective_group is None}
    mandatory = _closure_under_deps(cmap, seeds, passed_set, use_coreqs=False)
    specs, err = _elective_group_specs(curriculum, passed_set, mandatory)
    if err is not None:
        raise ValueError(err)

    def order(code: str) -> tuple[int, int, str]:
        return depth[code], cmap[code].credits, code

    deadline = time.perf_counter() + 5.0
    chosen: set[str] | None = None
    has_choice = False
    try:
        for limit in sorted({depth[c] for spec in specs for c in spec.candidates}) or [0]:
            limited = [
                replace(spec, candidates=[c for c in spec.candidates if depth[c] <= limit]) for spec in specs
            ]
            found = _iter_elective_selections(
                curriculum, passed_set, mandatory, limited, False, order, deadline
            )
            chosen = next(found, None)
            if chosen is not None:
                break
        if chosen is not None and specs:
            every = _iter_elective_selections(
                curriculum, passed_set, mandatory, specs, False, order, deadline
            )
            has_choice = len(list(itertools.islice(every, 2))) > 1
    except _SelectionTimeout:
        if chosen is None:
            raise ValueError("Hết thời gian khi tìm cách chọn môn tự chọn.") from None
        has_choice = True
    if chosen is None:
        raise ValueError(_NO_SELECTION)
    return _SimpleSelection(
        active=[c.code for c in curriculum.courses if c.code in chosen],
        min_depth=max((depth[c] for c in chosen), default=0),
        min_size=len(mandatory) + sum(len(spec.least(cmap)[0]) for spec in specs),
        has_choice=has_choice,
    )


def schedule_unbounded(
    curriculum: Curriculum,
    passed: AbstractSet[str] = frozenset(),
) -> ScheduleResult:
    """T2: Exact longest-path DP schedule when k = infinity and L = infinity."""
    t0 = time.perf_counter()
    try:
        selection = _select_active_for_simple_sched(curriculum, passed)
    except ValueError as exc:
        return _infeasible_result("unbounded_dp", t0, str(exc))
    active = selection.active
    if not active:
        return _empty_result("unbounded_dp", t0)

    active_set = set(active)
    cmap = curriculum.course_map()
    strict_edges, _ = _active_edges(curriculum, active_set, include_coreqs=False)
    topo = topo_sort_kahn(active, strict_edges)

    term_of: dict[str, int] = {}
    for code in topo:
        prereqs = [p for p in cmap[code].prereqs if p in active_set]
        term_of[code] = 1 if not prereqs else 1 + max(term_of[p] for p in prereqs)

    max_term = max(term_of.values())
    buckets: list[list[str]] = [[] for _ in range(max_term)]
    for code in topo:
        buckets[term_of[code] - 1].append(code)
    semesters = tuple(tuple(b) for b in buckets)
    return ScheduleResult(
        status="optimal",
        semesters=semesters,
        total_semesters=max_term,
        lb=max_term,
        ub=max_term,
        gap=0.0,
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm="unbounded_dp",
        stop_reason="exact_longest_path_dp",
    )


def _bound_over_choices(
    selection: _SimpleSelection, total: int, max_courses: int
) -> tuple[int, SolveStatus]:
    """Bounds for an algorithm that is exact on the chosen set C'.

    When the electives could be chosen otherwise, another C' might need fewer semesters, so only
    max(shortest possible longest path, ceil(smallest |C'| / k)) is certain.
    """
    if not selection.has_choice:
        return total, "optimal"
    lb = max(selection.min_depth, math.ceil(selection.min_size / max_courses))
    return lb, "optimal" if lb == total else "feasible"


def _run_hu_intree(
    nodes: Sequence[str],
    edges: Sequence[tuple[str, str]],
    max_courses: int,
) -> list[tuple[str, ...]]:
    """Hu (1961) level scheduling on an in-tree forest."""
    topo = topo_sort_kahn(nodes, edges)
    succ: dict[str, list[str]] = {u: [] for u in nodes}
    indeg: dict[str, int] = {u: 0 for u in nodes}
    for u, v in edges:
        succ[u].append(v)
        indeg[v] += 1

    level: dict[str, int] = {}
    for u in reversed(topo):
        level[u] = 1 if not succ[u] else 1 + max(level[v] for v in succ[u])

    idx_of = {u: i for i, u in enumerate(nodes)}
    ready = [u for u in nodes if indeg[u] == 0]
    semesters: list[tuple[str, ...]] = []
    remaining = len(nodes)
    while remaining > 0:
        ready.sort(key=lambda u: (-level[u], idx_of[u]))
        chosen = ready[:max_courses]
        ready = ready[max_courses:]
        semesters.append(tuple(chosen))
        remaining -= len(chosen)
        for u in chosen:
            for v in succ[u]:
                indeg[v] -= 1
                if indeg[v] == 0:
                    ready.append(v)
    return semesters


def schedule_hu(
    curriculum: Curriculum,
    max_courses: int,
    passed: AbstractSet[str] = frozenset(),
) -> ScheduleResult:
    """T5: Hu (1961) optimal polynomial algorithm for in-tree and out-tree forests."""
    t0 = time.perf_counter()
    try:
        selection = _select_active_for_simple_sched(curriculum, passed)
    except ValueError as exc:
        return _infeasible_result("hu", t0, str(exc))
    active = selection.active
    if not active:
        return _empty_result("hu", t0)
    if max_courses <= 0:
        return _infeasible_result("hu", t0, "Số môn tối đa mỗi kỳ phải >= 1.")

    active_set = set(active)
    strict_edges, _ = _active_edges(curriculum, active_set, include_coreqs=False)
    # Deduplicate edges
    unique_edges = list(dict.fromkeys(strict_edges))

    if is_intree_forest(active, unique_edges):
        semesters = tuple(_run_hu_intree(active, unique_edges, max_courses))
        reason = "hu_intree_optimal"
    elif is_outtree_forest(active, unique_edges):
        rev_edges = [(v, u) for u, v in unique_edges]
        rev_sems = _run_hu_intree(active, rev_edges, max_courses)
        semesters = tuple(reversed(rev_sems))
        reason = "hu_outtree_reversed_optimal"
    else:
        raise ValueError("Đồ thị tiên quyết không phải rừng in-tree hoặc out-tree cho thuật toán Hu.")

    total = len(semesters)
    lb, status = _bound_over_choices(selection, total, max_courses)
    return ScheduleResult(
        status=status,
        semesters=semesters,
        total_semesters=total,
        lb=lb,
        ub=total,
        gap=_compute_gap(lb, total),
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm="hu",
        stop_reason=reason,
    )


def schedule_coffman_graham(
    curriculum: Curriculum,
    max_courses: int,
    passed: AbstractSet[str] = frozenset(),
) -> ScheduleResult:
    """T3: Coffman-Graham (1972) algorithm on transitive reduction (provably optimal for k=2)."""
    t0 = time.perf_counter()
    try:
        selection = _select_active_for_simple_sched(curriculum, passed)
    except ValueError as exc:
        return _infeasible_result("coffman_graham", t0, str(exc))
    active = selection.active
    if not active:
        return _empty_result("coffman_graham", t0)
    if max_courses <= 0:
        return _infeasible_result("coffman_graham", t0, "Số môn tối đa mỗi kỳ phải >= 1.")

    n = len(active)
    idx_of = {code: i for i, code in enumerate(active)}
    active_set = set(active)
    strict_edges, _ = _active_edges(curriculum, active_set, include_coreqs=False)
    topo = topo_sort_kahn(active, strict_edges)
    int_topo = [idx_of[c] for c in topo]
    int_edges = [(idx_of[u], idx_of[v]) for u, v in strict_edges]

    # Step 1: Coffman-Graham MUST operate on the transitive reduction (Hasse edges).
    hasse_int, _ = dag_reduction_bitset(n, int_edges, topo_order=int_topo)
    succ: list[list[int]] = [[] for _ in range(n)]
    preds: list[list[int]] = [[] for _ in range(n)]
    out_rem = [0] * n
    indeg = [0] * n
    for u, v in hasse_int:
        succ[u].append(v)
        preds[v].append(u)
        out_rem[u] += 1
        indeg[v] += 1

    # Step 2: Assign lexicographic labels 1..n from sinks backward.
    labels = [0] * n
    eligible = {u for u in range(n) if out_rem[u] == 0}
    for next_label in range(1, n + 1):
        best_u = -1
        best_sig: tuple[int, ...] | None = None
        for u in eligible:
            sig = tuple(sorted((labels[v] for v in succ[u]), reverse=True))
            if best_sig is None or sig < best_sig or (sig == best_sig and u < best_u):
                best_sig = sig
                best_u = u
        labels[best_u] = next_label
        eligible.remove(best_u)
        for p in preds[best_u]:
            out_rem[p] -= 1
            if out_rem[p] == 0:
                eligible.add(p)

    # Step 3: List scheduling in descending label order.
    ready = [u for u in range(n) if indeg[u] == 0]
    semesters: list[tuple[str, ...]] = []
    remaining = n
    while remaining > 0:
        ready.sort(key=lambda u: -labels[u])
        chosen = ready[:max_courses]
        ready = ready[max_courses:]
        semesters.append(tuple(active[u] for u in chosen))
        remaining -= len(chosen)
        for u in chosen:
            for v in succ[u]:
                indeg[v] -= 1
                if indeg[v] == 0:
                    ready.append(v)

    total = len(semesters)
    if max_courses == 2:
        lb, status = _bound_over_choices(selection, total, max_courses)
        stop_reason = "coffman_graham_k2_optimal"
    else:
        # max(longest path, ceil(|C'| / k)), valid for every choice of electives.
        lb = max(selection.min_depth, math.ceil(selection.min_size / max_courses))
        status = "optimal" if lb == total else "feasible"
        stop_reason = "coffman_graham_heuristic"

    return ScheduleResult(
        status=status,
        semesters=tuple(semesters),
        total_semesters=total,
        lb=lb,
        ub=total,
        gap=_compute_gap(lb, total),
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm="coffman_graham",
        stop_reason=stop_reason,
    )


@dataclass(frozen=True)
class _Item:
    """Atomic scheduling unit (a single course or a mutual-corequisite SCC)."""

    courses: tuple[str, ...]
    credits: int
    size: int
    parity: Parity
    min_term: int


@dataclass
class _CompiledSubproblem:
    items: list[_Item]
    strict_prereq_mask: list[int]
    weak_coreq_mask: list[int]
    strict_succ: list[list[int]]
    weak_succ: list[list[int]]
    tail_by_parity: dict[TermParity, list[int]]
    full_mask: int
    total_courses: int
    total_credits: int


def _combine_parity(parities: Sequence[Parity], use_parity: bool) -> Parity | None:
    if not use_parity:
        return "any"
    seen: set[Parity] = {p for p in parities if p != "any"}
    if len(seen) > 1:
        return None
    if len(seen) == 1:
        return next(iter(seen))
    return "any"


def _compile_subproblem(
    curriculum: Curriculum,
    active_codes: AbstractSet[str],
    constraints: ScheduleConstraints,
) -> tuple[_CompiledSubproblem | None, str | None]:
    """Compile a concrete set of courses into coreq-SCC items and precompute parity-aware tails."""
    cmap = curriculum.course_map()
    nodes = [c.code for c in curriculum.courses if c.code in active_codes]
    if not nodes:
        return (
            _CompiledSubproblem(
                items=[],
                strict_prereq_mask=[],
                weak_coreq_mask=[],
                strict_succ=[],
                weak_succ=[],
                tail_by_parity={"odd": [], "even": []},
                full_mask=0,
                total_courses=0,
                total_credits=0,
            ),
            None,
        )

    strict_edges, weak_edges = _active_edges(
        curriculum, active_codes, include_coreqs=constraints.use_coreqs
    )

    # Check strict cycle and mixed strict+coreq cycle
    strict_cycle = find_cycle(nodes, strict_edges)
    if strict_cycle is not None:
        raise CycleError(strict_cycle)
    if constraints.use_coreqs and weak_edges:
        mixed = find_mixed_cycle(nodes, strict_edges, weak_edges)
        if mixed is not None:
            return None, f"Phát hiện chu trình hỗn hợp tiên quyết/song hành: {' → '.join(mixed)}"

    # Collapse mutual corequisite SCCs into atomic items
    if constraints.use_coreqs and weak_edges:
        sccs = tarjan_scc(nodes, weak_edges)
    else:
        sccs = [[u] for u in nodes]

    # Deterministic ordering of items
    node_order = {code: i for i, code in enumerate(nodes)}
    sorted_sccs = [tuple(sorted(comp, key=lambda c: node_order[c])) for comp in sccs]
    sorted_sccs.sort(key=lambda comp: node_order[comp[0]])

    comp_of: dict[str, int] = {}
    items: list[_Item] = []
    for idx, comp in enumerate(sorted_sccs):
        for code in comp:
            comp_of[code] = idx
        credits = sum(cmap[c].credits for c in comp)
        size = len(comp)
        parity = _combine_parity([cmap[c].parity for c in comp], constraints.use_parity)
        if parity is None:
            return None, f"Cụm song hành {', '.join(comp)} xung đột kỳ chẵn/lẻ."
        if constraints.max_courses is not None and size > constraints.max_courses:
            return (
                None,
                f"Cụm song hành {', '.join(comp)} ({size} môn) vượt giới hạn {constraints.max_courses} môn/kỳ.",
            )
        if constraints.max_credits is not None and credits > constraints.max_credits:
            return (
                None,
                f"Môn/cụm {', '.join(comp)} ({credits} tín chỉ) vượt giới hạn {constraints.max_credits} tín chỉ/kỳ.",
            )
        min_term = max((constraints.min_term_for_course.get(c, 1) for c in comp), default=1)
        items.append(_Item(courses=comp, credits=credits, size=size, parity=parity, min_term=min_term))

    m = len(items)
    strict_prereq_mask = [0] * m
    weak_coreq_mask = [0] * m
    strict_succ_sets: list[set[int]] = [set() for _ in range(m)]
    weak_succ_sets: list[set[int]] = [set() for _ in range(m)]

    for u, v in strict_edges:
        cu, cv = comp_of[u], comp_of[v]
        if cu == cv:
            return None, f"Xung đột tiên quyết và song hành giữa {u} và {v}."
        strict_prereq_mask[cv] |= 1 << cu
        strict_succ_sets[cu].add(cv)

    for u, v in weak_edges:
        cu, cv = comp_of[u], comp_of[v]
        if cu != cv:
            weak_coreq_mask[cv] |= 1 << cu
            weak_succ_sets[cu].add(cv)

    strict_succ = [sorted(s) for s in strict_succ_sets]
    weak_succ = [sorted(s) for s in weak_succ_sets]

    # Topological order on combined (strict U weak) condensation DAG (guaranteed acyclic)
    comb_edges: list[tuple[str, str]] = []
    str_ids = [str(i) for i in range(m)]
    for ui in range(m):
        for vi in strict_succ[ui]:
            comb_edges.append((str(ui), str(vi)))
        for vi in weak_succ[ui]:
            comb_edges.append((str(ui), str(vi)))
    topo_items = [int(x) for x in topo_sort_kahn(str_ids, comb_edges)]

    # Parity-aware remaining-path lower bound tail_by_parity[p][i]
    tail_odd = [1] * m
    tail_even = [1] * m
    for ui in reversed(topo_items):
        p_u = items[ui].parity

        # Compute cost if ui is scheduled at parity == 'odd'
        c_odd = 1
        for wi in weak_succ[ui]:
            if tail_odd[wi] > c_odd:
                c_odd = tail_odd[wi]
        for vi in strict_succ[ui]:
            if 1 + tail_even[vi] > c_odd:
                c_odd = 1 + tail_even[vi]

        # Compute cost if ui is scheduled at parity == 'even'
        c_even = 1
        for wi in weak_succ[ui]:
            if tail_even[wi] > c_even:
                c_even = tail_even[wi]
        for vi in strict_succ[ui]:
            if 1 + tail_odd[vi] > c_even:
                c_even = 1 + tail_odd[vi]

        if p_u == "any":
            tail_odd[ui] = c_odd
            tail_even[ui] = c_even
        elif p_u == "odd":
            tail_odd[ui] = c_odd
            tail_even[ui] = 1 + c_odd
        else:  # p_u == "even"
            tail_even[ui] = c_even
            tail_odd[ui] = 1 + c_even

    return (
        _CompiledSubproblem(
            items=items,
            strict_prereq_mask=strict_prereq_mask,
            weak_coreq_mask=weak_coreq_mask,
            strict_succ=strict_succ,
            weak_succ=weak_succ,
            tail_by_parity={"odd": tail_odd, "even": tail_even},
            full_mask=(1 << m) - 1,
            total_courses=sum(it.size for it in items),
            total_credits=sum(it.credits for it in items),
        ),
        None,
    )


def _admissible_lb_general(
    sub: _CompiledSubproblem,
    rem_mask: int,
    term: int,
    constraints: ScheduleConstraints,
) -> int:
    """Admissible lower bound on remaining semesters from `term` onward."""
    if rem_mask == 0:
        return 0
    cur_parity = _term_parity(term, constraints.start_term_parity)
    rem_count = 0
    rem_credits = 0
    odd_count = 0
    odd_credits = 0
    even_count = 0
    even_credits = 0
    path_lb = 0

    mask = rem_mask
    items = sub.items
    tail_map = sub.tail_by_parity
    while mask:
        lsb = mask & -mask
        i = lsb.bit_length() - 1
        mask ^= lsb
        it = items[i]
        rem_count += it.size
        rem_credits += it.credits
        if it.parity == "odd":
            odd_count += it.size
            odd_credits += it.credits
        elif it.parity == "even":
            even_count += it.size
            even_credits += it.credits

        eff_term = term if term >= it.min_term else it.min_term
        eff_p = _term_parity(eff_term, constraints.start_term_parity)
        cand = (eff_term - term) + tail_map[eff_p][i]
        if cand > path_lb:
            path_lb = cand

    lb = path_lb
    if constraints.max_courses is not None:
        k = constraints.max_courses
        lb = max(lb, math.ceil(rem_count / k))
        if odd_count > 0:
            odd_terms = math.ceil(odd_count / k)
            lb = max(lb, 2 * odd_terms - (1 if cur_parity == "odd" else 0))
        if even_count > 0:
            even_terms = math.ceil(even_count / k)
            lb = max(lb, 2 * even_terms - (1 if cur_parity == "even" else 0))

    if constraints.max_credits is not None:
        cap = constraints.max_credits
        lb = max(lb, math.ceil(rem_credits / cap))
        if odd_credits > 0:
            odd_terms = math.ceil(odd_credits / cap)
            lb = max(lb, 2 * odd_terms - (1 if cur_parity == "odd" else 0))
        if even_credits > 0:
            even_terms = math.ceil(even_credits / cap)
            lb = max(lb, 2 * even_terms - (1 if cur_parity == "even" else 0))

    return lb


def _company_lb(heavy: Sequence[tuple[int, int]], credits: Sequence[int], constraints: ScheduleConstraints) -> int:
    """Lower bound from heavy courses: few others fit in the same semester as, say, a 10-credit thesis.

    `heavy` lists (credits, size) of units every schedule contains; `credits` holds the credits of every
    course to be taken (for a free choice, the cheapest ones). Units that are pairwise too heavy to share
    a semester occupy different semesters, and the one with unit i holds at most occupancy(i) courses.
    """
    k, cap = constraints.max_courses, constraints.max_credits
    if k is None or cap is None or not credits:
        return 0
    cheapest = sorted(credits)
    best = 0
    reserved = 0
    previous: int | None = None
    for count, (unit_credits, size) in enumerate(sorted(heavy, reverse=True), start=1):
        if previous is not None and previous + unit_credits <= cap:
            break
        previous = unit_credits
        room = cap - unit_credits
        company = 0
        for cr in cheapest:
            if cr > room or size + company >= k:
                break
            room -= cr
            company += 1
        reserved += size + company
        best = max(best, count + math.ceil(max(0, len(credits) - reserved) / k))
    return best


def _root_lb(sub: _CompiledSubproblem, constraints: ScheduleConstraints, curriculum: Curriculum) -> int:
    """Best lower bound for one fixed set of courses."""
    cmap = curriculum.course_map()
    return max(
        _admissible_lb_general(sub, sub.full_mask, 1, constraints),
        _company_lb(
            [(it.credits, it.size) for it in sub.items],
            [cmap[c].credits for it in sub.items for c in it.courses],
            constraints,
        ),
    )


def _fit_in_terms(
    sub: _CompiledSubproblem,
    constraints: ScheduleConstraints,
    target: int,
    backward: bool,
    rng: random.Random | None,
) -> list[tuple[str, ...]] | None:
    """Try to place every course in exactly `target` semesters, filling them from one end.

    Greedy with one look-ahead: a semester must take enough courses for the others to still fit in the
    semesters left, so a heavy course is taken only if enough light ones fit beside it.
    """
    items = sub.items
    m = len(items)
    size_cap = constraints.max_courses if constraints.max_courses is not None else sub.total_courses
    credit_cap = constraints.max_credits if constraints.max_credits is not None else sub.total_credits

    # before[i]: units that must already be placed; beside[i]: units that must be placed by the same semester.
    before = [0] * m
    beside = [0] * m
    if backward:
        for u in range(m):
            for v in sub.strict_succ[u]:
                before[u] |= 1 << v
            for v in sub.weak_succ[u]:
                beside[u] |= 1 << v
    else:
        before = sub.strict_prereq_mask
        beside = sub.weak_coreq_mask

    # Longest chain still to be placed after each unit, in the direction of travel.
    chain = [1] * m
    changed = True
    while changed:
        changed = False
        for v in range(m):
            for mask, step in ((before[v], 1), (beside[v], 0)):
                while mask:
                    lsb = mask & -mask
                    mask ^= lsb
                    u = lsb.bit_length() - 1
                    if chain[u] < chain[v] + step:
                        chain[u] = chain[v] + step
                        changed = True

    noise = [rng.random() if rng is not None else 0.0 for _ in range(m)]
    light_first = rng is not None and rng.random() < 0.5
    # A course offered in only half of the semesters should not give its place to one offered in all.
    parity_bonus = rng.choice((0.0, 1.0, 3.0)) if rng is not None else 1.0
    order = sorted(
        range(m),
        key=lambda i: (
            -(chain[i] + 1.5 * noise[i] + (parity_bonus if items[i].parity != "any" else 0.0)),
            items[i].credits if light_first else -items[i].credits,
            i,
        ),
    )

    terms: list[int] = [0] * target
    rem = sub.full_mask
    rem_courses = sub.total_courses
    rem_credits = sub.total_credits
    for step in range(target):
        term = target - step if backward else step + 1
        parity = _term_parity(term, constraints.start_term_parity)
        left = target - step - 1
        need_courses = rem_courses - size_cap * left
        need_credits = rem_credits - credit_cap * left
        if need_courses > size_cap or need_credits > credit_cap:
            return None

        def pack_of(root: int) -> int:
            pack, stack = 0, [root]
            while stack:
                u = stack.pop()
                if pack >> u & 1:
                    continue
                it = items[u]
                if before[u] & rem or term < it.min_term or it.parity not in ("any", parity):
                    return 0
                pack |= 1 << u
                extra = beside[u] & rem
                while extra:
                    lsb = extra & -extra
                    extra ^= lsb
                    stack.append(lsb.bit_length() - 1)
            return pack

        ready = [(i, pack_of(i)) for i in order if rem >> i & 1]
        ready = [(i, pack) for i, pack in ready if pack]
        singles = sorted((items[i].credits, i) for i, pack in ready if pack == 1 << i and items[i].size == 1)
        chosen = used_courses = used_credits = 0
        for _, pack in ready:
            delta = pack & ~chosen
            if not delta:
                continue
            d_courses = d_credits = 0
            mask = delta
            while mask:
                lsb = mask & -mask
                mask ^= lsb
                d_courses += items[lsb.bit_length() - 1].size
                d_credits += items[lsb.bit_length() - 1].credits
            courses, credits = used_courses + d_courses, used_credits + d_credits
            if courses > size_cap or credits > credit_cap:
                continue
            for cr, i in singles:
                if courses >= need_courses or credits + cr > credit_cap:
                    break
                if not (chosen | delta) >> i & 1:
                    courses += 1
                    credits += cr
            if courses < need_courses:
                continue
            chosen |= delta
            used_courses += d_courses
            used_credits += d_credits
        if used_courses < need_courses or used_credits < need_credits:
            return None
        terms[term - 1] = chosen
        rem ^= chosen
        rem_courses -= used_courses
        rem_credits -= used_credits

    if rem or not terms[0] or not terms[-1]:
        return None
    return [
        tuple(c for i in range(m) if mask >> i & 1 for c in items[i].courses)
        for mask in terms
    ]


def _shorten(
    sub: _CompiledSubproblem,
    constraints: ScheduleConstraints,
    ub: int,
    lb: int,
    attempts: int,
    deadline: float,
) -> list[tuple[str, ...]] | None:
    """Look for schedules shorter than `ub`; deterministic, because the seed is fixed."""
    rng = random.Random(len(sub.items))
    best: list[tuple[str, ...]] | None = None
    target = ub - 1
    while target >= max(lb, 1):
        found = None
        for attempt in range(attempts):
            if time.perf_counter() >= deadline:
                return best
            found = _fit_in_terms(sub, constraints, target, attempt % 2 == 0, rng if attempt >= 2 else None)
            if found is not None:
                break
        if found is None:
            return best
        best = found
        target -= 1
    return best


def _coreq_pack_for_item(
    sub: _CompiledSubproblem,
    item_idx: int,
    rem_mask: int,
    term: int,
    term_parity: TermParity,
) -> int | None:
    """Return bitmask of item_idx + all its uncompleted directional coreqs if all are ready at `term`."""
    pack = 0
    stack = [item_idx]
    items = sub.items
    while stack:
        u = stack.pop()
        bit = 1 << u
        if pack & bit:
            continue
        it = items[u]
        if (sub.strict_prereq_mask[u] & rem_mask) != 0:
            return None
        if term < it.min_term:
            return None
        if it.parity != "any" and it.parity != term_parity:
            return None
        pack |= bit
        co_mask = sub.weak_coreq_mask[u] & rem_mask
        while co_mask:
            lsb = co_mask & -co_mask
            co = lsb.bit_length() - 1
            co_mask ^= lsb
            if not (pack & lsb):
                stack.append(co)
    return pack


def _run_list_on_compiled(
    sub: _CompiledSubproblem,
    constraints: ScheduleConstraints,
) -> list[tuple[str, ...]] | None:
    """List-scheduling heuristic on a compiled subproblem; returns None if stuck/infeasible."""
    rem_mask = sub.full_mask
    if rem_mask == 0:
        return []
    items = sub.items
    m = len(items)
    max_min_term = max((it.min_term for it in items), default=1)
    max_courses = constraints.max_courses
    max_credits = constraints.max_credits

    semesters: list[tuple[str, ...]] = []
    term = 1
    empty_streak = 0
    while rem_mask:
        cur_p = _term_parity(term, constraints.start_term_parity)
        tail_p = sub.tail_by_parity[cur_p]

        # Collect all individually packable items
        candidates: list[int] = []
        mask = rem_mask
        while mask:
            lsb = mask & -mask
            i = lsb.bit_length() - 1
            mask ^= lsb
            if _coreq_pack_for_item(sub, i, rem_mask, term, cur_p) is not None:
                candidates.append(i)

        # Priority: longest remaining parity-aware path, then out-degree, then credits, then index
        candidates.sort(
            key=lambda i: (
                -tail_p[i],
                -(len(sub.strict_succ[i]) + len(sub.weak_succ[i])),
                -items[i].credits,
                i,
            )
        )

        chosen_mask = 0
        used_courses = 0
        used_credits = 0
        for i in candidates:
            if chosen_mask & (1 << i):
                continue
            pack = _coreq_pack_for_item(sub, i, rem_mask, term, cur_p)
            if pack is None:
                continue
            delta = pack & ~chosen_mask
            d_courses = 0
            d_credits = 0
            dm = delta
            while dm:
                lsb = dm & -dm
                j = lsb.bit_length() - 1
                dm ^= lsb
                d_courses += items[j].size
                d_credits += items[j].credits
            if max_courses is not None and used_courses + d_courses > max_courses:
                continue
            if max_credits is not None and used_credits + d_credits > max_credits:
                continue
            chosen_mask |= delta
            used_courses += d_courses
            used_credits += d_credits

        if chosen_mask == 0:
            empty_streak += 1
            if term > max_min_term and empty_streak >= 2:
                return None
            semesters.append(())
        else:
            empty_streak = 0
            term_courses: list[str] = []
            cm = chosen_mask
            while cm:
                lsb = cm & -cm
                j = lsb.bit_length() - 1
                cm ^= lsb
                term_courses.extend(items[j].courses)
            semesters.append(tuple(term_courses))
            rem_mask ^= chosen_mask

        term += 1
        if term > max_min_term + 4 * m + 10:
            return None

    return semesters


def _prepare_elective_options(
    curriculum: Curriculum,
    passed: AbstractSet[str],
    constraints: ScheduleConstraints,
) -> tuple[set[str], list[_GroupNeed], str | None]:
    """Return (mandatory courses, what each group still needs, error or None)."""
    cmap = curriculum.course_map()
    passed_set = set(passed) & set(cmap.keys())
    mandatory_seeds = {
        c.code
        for c in curriculum.courses
        if c.code not in passed_set
        and (c.elective_group is None or c.code in constraints.forced_courses)
    }
    mandatory = _closure_under_deps(cmap, mandatory_seeds, passed_set, constraints.use_coreqs)

    # Check if mandatory alone is feasible
    _, err = _compile_subproblem(curriculum, mandatory, constraints)
    if err is not None:
        return mandatory, [], err

    group_specs, err = _elective_group_specs(curriculum, passed_set, mandatory, constraints.max_credits)
    return mandatory, group_specs, err


def _global_elective_lb(
    curriculum: Curriculum,
    mandatory_sub: _CompiledSubproblem,
    group_specs: Sequence[_GroupNeed],
    constraints: ScheduleConstraints,
) -> int:
    """Admissible LB across all possible simultaneous elective group choices."""
    cmap = curriculum.course_map()
    base_lb = _admissible_lb_general(mandatory_sub, mandatory_sub.full_mask, 1, constraints)
    least = [spec.least(cmap) for spec in group_specs]
    extra_courses = sum(len(courses) for courses, _ in least)
    extra_credits = sum(credits for _, credits in least)

    lb = base_lb
    if constraints.max_courses is not None:
        lb = max(lb, math.ceil((mandatory_sub.total_courses + extra_courses) / constraints.max_courses))
    if constraints.max_credits is not None:
        lb = max(lb, math.ceil((mandatory_sub.total_credits + extra_credits) / constraints.max_credits))
    cheapest = [cmap[c].credits for it in mandatory_sub.items for c in it.courses]
    for courses, _ in least:
        cheapest.extend(courses)
    return max(lb, _company_lb([(it.credits, it.size) for it in mandatory_sub.items], cheapest, constraints))


def _follow_standard_plan(
    curriculum: Curriculum,
    constraints: ScheduleConstraints,
    passed: AbstractSet[str],
    res: ScheduleResult,
) -> ScheduleResult:
    """Among schedules of the same length, move towards the school's own plan (`recommended_term`).

    Minimizing the number of semesters alone may put the thesis in the middle. The plan is aligned at the
    last semester, and a course moves, or swaps with another one, while that brings the total closer to it.
    The set of courses and the number of semesters do not change.
    """
    total = len(res.semesters)
    cmap = curriculum.course_map()
    planned = [c.recommended_term for c in curriculum.courses if c.recommended_term is not None]
    if total < 2 or not planned:
        return res
    shift = total - max(planned)
    term_of = {code: t for t, sem in enumerate(res.semesters, start=1) for code in sem}
    target = {
        code: max(1, rec + shift) for code in term_of if (rec := cmap[code].recommended_term) is not None
    }
    coreqs = {code: cmap[code].coreqs if constraints.use_coreqs else () for code in term_of}
    later: dict[str, list[str]] = {code: [] for code in term_of}
    beside_later: dict[str, list[str]] = {code: [] for code in term_of}
    for code in term_of:
        for pre in cmap[code].prereqs:
            if pre in term_of and pre not in passed:
                later[pre].append(code)
        for co in coreqs[code]:
            if co in term_of and co not in passed:
                beside_later[co].append(code)
    count = [0] + [len(sem) for sem in res.semesters]
    load = [0] + [sum(cmap[code].credits for code in sem) for sem in res.semesters]

    def distance(code: str, term: int) -> int:
        return abs(term - target[code]) * cmap[code].credits if code in target else 0

    def fits(code: str) -> bool:
        term, course = term_of[code], cmap[code]
        parity = _term_parity(term, constraints.start_term_parity)
        return (
            (not constraints.use_parity or course.parity in ("any", parity))
            and term >= constraints.min_term_for_course.get(code, 1)
            and all(term_of.get(x, 0) < term for x in course.prereqs)
            and all(term_of.get(x, 0) <= term for x in coreqs[code])
            and all(term_of[x] > term for x in later[code])
            and all(term_of[x] >= term for x in beside_later[code])
        )

    def within_limits(term: int) -> bool:
        return (
            count[term] >= 1
            and (constraints.max_courses is None or count[term] <= constraints.max_courses)
            and (constraints.max_credits is None or load[term] <= constraints.max_credits)
        )

    def place(code: str, term: int) -> None:
        old = term_of[code]
        count[old] -= 1
        load[old] -= cmap[code].credits
        term_of[code] = term
        count[term] += 1
        load[term] += cmap[code].credits

    def improve(code: str) -> bool:
        here = term_of[code]
        others: list[str | None] = [None, *(x for x in term_of if term_of[x] != here)]
        wanted = range(1, total + 1)
        for term in sorted(wanted, key=lambda t: distance(code, t)):
            if distance(code, term) >= distance(code, here):
                return False
            for other in others:
                if other is not None and term_of[other] != term:
                    continue
                gain = distance(code, here) - distance(code, term)
                if other is not None:
                    gain += distance(other, term) - distance(other, here)
                if gain <= 0:
                    continue
                place(code, term)
                if other is not None:
                    place(other, here)
                if (
                    within_limits(term)
                    and within_limits(here)
                    and fits(code)
                    and (other is None or fits(other))
                ):
                    return True
                if other is not None:
                    place(other, term)
                place(code, here)
        return False

    for _ in range(20):
        order = sorted(target, key=lambda code: (-distance(code, term_of[code]), code))
        if not any([improve(code) for code in order]):
            break
    position = {c.code: i for i, c in enumerate(curriculum.courses)}
    semesters: list[list[str]] = [[] for _ in range(total)]
    for code in sorted(term_of, key=position.__getitem__):
        semesters[term_of[code] - 1].append(code)
    return replace(res, semesters=tuple(tuple(sem) for sem in semesters))


def schedule_list_heuristic(
    curriculum: Curriculum,
    constraints: ScheduleConstraints,
    passed: AbstractSet[str] = frozenset(),
) -> ScheduleResult:
    """T3/T4: Longest-remaining-path list scheduling heuristic supporting full F3 constraints."""
    passed_set = set(passed) & set(curriculum.course_map().keys())
    res = _follow_standard_plan(
        curriculum, constraints, passed_set, _list_heuristic(curriculum, constraints, passed_set)
    )
    return _with_quota_warning(curriculum, passed_set, res)


def _list_heuristic(
    curriculum: Curriculum,
    constraints: ScheduleConstraints,
    passed_set: set[str],
) -> ScheduleResult:
    t0 = time.perf_counter()
    if constraints.max_courses is not None and constraints.max_courses <= 0:
        if any(c.code not in passed_set for c in curriculum.courses):
            return _infeasible_result("list_heuristic", t0, "Số môn tối đa mỗi kỳ phải >= 1.")
    if constraints.max_credits is not None and constraints.max_credits <= 0:
        if any(c.code not in passed_set for c in curriculum.courses):
            return _infeasible_result("list_heuristic", t0, "Số tín chỉ tối đa mỗi kỳ phải >= 1.")

    mandatory, group_specs, err = _prepare_elective_options(curriculum, passed_set, constraints)
    if err is not None:
        return _infeasible_result("list_heuristic", t0, err)

    mandatory_sub, err_m = _compile_subproblem(curriculum, mandatory, constraints)
    if err_m is not None or mandatory_sub is None:
        return _infeasible_result("list_heuristic", t0, err_m or "Không khả thi.")

    # The greedy choice of electives comes first; try a few more only if it cannot be scheduled.
    sub: _CompiledSubproblem | None = None
    sems: list[tuple[str, ...]] | None = None
    reason: str | None = None
    def selections(fewest_credits: bool) -> Iterator[set[str]]:
        every = _iter_elective_selections(
            curriculum, passed_set, mandatory, group_specs, constraints.use_coreqs, deadline=t0 + 2.0,
            min_terms=constraints.min_term_for_course, fewest_credits=fewest_credits,
        )
        return itertools.islice(every, 32)

    try:
        for active in (
            itertools.chain(selections(True), selections(False))
            if any(spec.by_credits for spec in group_specs)
            else selections(False)
        ):
            if not active:
                return _empty_result("list_heuristic", t0)
            sub, err_s = _compile_subproblem(curriculum, active, constraints)
            if err_s is not None or sub is None:
                reason = reason or err_s
                continue
            sems = _run_list_on_compiled(sub, constraints)
            if sems is not None:
                break
            reason = reason or "Không tìm thấy lịch hợp lệ với ràng buộc hiện tại."
    except _SelectionTimeout:
        reason = reason or "Hết thời gian khi tìm cách chọn môn tự chọn."
    if sub is None or sems is None:
        return _infeasible_result("list_heuristic", t0, reason or _NO_SELECTION)

    lb = (
        _global_elective_lb(curriculum, mandatory_sub, group_specs, constraints)
        if group_specs
        else _root_lb(sub, constraints, curriculum)
    )
    total = len(sems)
    status: SolveStatus = "optimal" if lb == total else "feasible"
    return ScheduleResult(
        status=status,
        semesters=tuple(sems),
        total_semesters=total,
        lb=lb,
        ub=total,
        gap=_compute_gap(lb, total),
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm="list_heuristic",
        stop_reason="longest_path_list_heuristic",
    )


def _is_pure_unit_dag(
    curriculum: Curriculum,
    active: AbstractSet[str],
    constraints: ScheduleConstraints,
) -> bool:
    if constraints.max_credits is not None:
        return False
    if constraints.min_term_for_course:
        return False
    cmap = curriculum.course_map()
    for code in active:
        c = cmap[code]
        if constraints.use_parity and c.parity != "any":
            return False
        if constraints.use_coreqs and any(co in active for co in c.coreqs):
            return False
    return True


def _solve_pure_unit_bnb(
    curriculum: Curriculum,
    active: list[str],
    max_courses: int | None,
    t0: float,
    time_limit_s: float,
) -> ScheduleResult:
    """Fast exact bitmask IDA*/B&B for P | prec, p_j=1 | C_max with Fernandez/Hu LB & symmetry breaking."""
    n = len(active)
    if n == 0:
        return _empty_result("branch_and_bound", t0)

    active_set = set(active)
    if max_courses is None or max_courses >= n:
        res = schedule_unbounded(
            Curriculum(
                name=curriculum.name,
                institution=curriculum.institution,
                # `active` is already decided: drop the groups so that no course looks optional.
                courses=tuple(
                    replace(c, elective_group=None) for c in curriculum.courses if c.code in active_set
                ),
            )
        )
        return ScheduleResult(
            status="optimal",
            semesters=res.semesters,
            total_semesters=res.total_semesters,
            lb=res.total_semesters,
            ub=res.total_semesters,
            gap=0.0,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            algorithm="branch_and_bound",
            stop_reason="unbounded_exact_shortcut",
            nodes_explored=1,
        )

    k = max_courses
    strict_edges, _ = _active_edges(curriculum, active_set, include_coreqs=False)
    topo = topo_sort_kahn(active, strict_edges)

    if k == 1:
        sems = tuple((code,) for code in topo)
        return ScheduleResult(
            status="optimal",
            semesters=sems,
            total_semesters=n,
            lb=n,
            ub=n,
            gap=0.0,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            algorithm="branch_and_bound",
            stop_reason="k1_exact_topo",
            nodes_explored=1,
        )

    # Index nodes in topological order for clean bitmask manipulation
    idx_of = {code: i for i, code in enumerate(topo)}
    prereq_mask = [0] * n
    succ_mask = [0] * n
    succ_list: list[list[int]] = [[] for _ in range(n)]
    for u, v in strict_edges:
        iu, iv = idx_of[u], idx_of[v]
        if not (prereq_mask[iv] & (1 << iu)):
            prereq_mask[iv] |= 1 << iu
            succ_mask[iu] |= 1 << iv
            succ_list[iu].append(iv)

    # Longest remaining chain length tail[i] >= 1
    tail = [1] * n
    for i in range(n - 1, -1, -1):
        if succ_list[i]:
            tail[i] = 1 + max(tail[j] for j in succ_list[i])

    max_tail = max(tail)
    # level_ge_mask[d] = bitmask of nodes with tail[i] >= d
    level_ge_mask = [0] * (max_tail + 1)
    for d in range(1, max_tail + 1):
        m_d = 0
        for i in range(n):
            if tail[i] >= d:
                m_d |= 1 << i
        level_ge_mask[d] = m_d

    out_deg = [len(succ_list[i]) for i in range(n)]
    node_priority = sorted(range(n), key=lambda i: (-tail[i], -out_deg[i], i))

    # Build a sub-curriculum restricted to active courses for fast UB seeds
    sub_cur = Curriculum(
        name=curriculum.name,
        institution=curriculum.institution,
        courses=tuple(
            Course(
                code=c.code,
                name=c.name,
                credits=c.credits,
                prereqs=tuple(p for p in c.prereqs if p in active_set),
            )
            for c in curriculum.courses
            if c.code in active_set
        ),
    )

    # Initial upper bound via list heuristic (+ Coffman-Graham for k=2, Hu for forests)
    heur_res = schedule_list_heuristic(sub_cur, ScheduleConstraints(max_courses=k, use_parity=False, use_coreqs=False))
    best_sems: tuple[tuple[str, ...], ...] = heur_res.semesters
    best_ub = heur_res.total_semesters

    if k == 2:
        cg_res = schedule_coffman_graham(sub_cur, max_courses=2)
        if cg_res.total_semesters <= best_ub:
            best_sems = cg_res.semesters
            best_ub = cg_res.total_semesters
        return ScheduleResult(
            status="optimal",
            semesters=best_sems,
            total_semesters=best_ub,
            lb=best_ub,
            ub=best_ub,
            gap=0.0,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            algorithm="branch_and_bound",
            stop_reason="coffman_graham_k2_exact",
            nodes_explored=1,
        )

    unique_edges = list(dict.fromkeys(strict_edges))
    if is_intree_forest(active, unique_edges) or is_outtree_forest(active, unique_edges):
        hu_res = schedule_hu(sub_cur, max_courses=k)
        return ScheduleResult(
            status="optimal",
            semesters=hu_res.semesters,
            total_semesters=hu_res.total_semesters,
            lb=hu_res.total_semesters,
            ub=hu_res.total_semesters,
            gap=0.0,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            algorithm="branch_and_bound",
            stop_reason="hu_forest_exact",
            nodes_explored=1,
        )

    # Compute tight Fernandez/Hu LB for any bitmask `rem` and its `ready_mask`
    def compute_lb(rem: int, ready_mask: int) -> int:
        if rem == 0:
            return 0
        not_ready = rem & ~ready_mask
        lb = 1
        for d in range(1, max_tail + 1):
            lm = level_ge_mask[d]
            cnt = (rem & lm).bit_count()
            if cnt == 0:
                break
            val = (d - 1) + (cnt + k - 1) // k
            if val > lb:
                lb = val
            if not_ready:
                nr_cnt = (not_ready & lm).bit_count()
                if nr_cnt > 0:
                    val2 = d + (nr_cnt + k - 1) // k
                    if val2 > lb:
                        lb = val2
        return lb

    def get_ready_mask(rem: int) -> int:
        rm = 0
        m = rem
        while m:
            lsb = m & -m
            i = lsb.bit_length() - 1
            m ^= lsb
            if (prereq_mask[i] & rem) == 0:
                rm |= lsb
        return rm

    full_mask = (1 << n) - 1
    root_ready = get_ready_mask(full_mask)
    root_lb = compute_lb(full_mask, root_ready)

    if root_lb >= best_ub:
        return ScheduleResult(
            status="optimal",
            semesters=best_sems,
            total_semesters=best_ub,
            lb=best_ub,
            ub=best_ub,
            gap=0.0,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            algorithm="branch_and_bound",
            stop_reason="root_lb_equals_ub",
            nodes_explored=1,
        )

    deadline = t0 + time_limit_s
    nodes_explored = 0
    timed_out = False
    # failed_budget[rem] = largest remaining budget already proven impossible for `rem`
    failed_budget: dict[int, int] = {}

    def can_finish(rem: int, budget: int, path: list[int]) -> bool:
        nonlocal nodes_explored, timed_out
        if rem == 0:
            return True
        if budget <= 0:
            return False
        if failed_budget.get(rem, 0) >= budget:
            return False

        nodes_explored += 1
        if (nodes_explored & 1023) == 0 and time.perf_counter() >= deadline:
            timed_out = True
            return False

        ready_mask = get_ready_mask(rem)
        if compute_lb(rem, ready_mask) > budget:
            if budget > failed_budget.get(rem, 0):
                failed_budget[rem] = budget
            return False

        ready_cnt = ready_mask.bit_count()
        # Dominance rule 1: if ready_cnt <= k, taking all ready jobs strictly dominates.
        if ready_cnt <= k:
            path.append(ready_mask)
            if can_finish(rem ^ ready_mask, budget - 1, path):
                return True
            path.pop()
            if not timed_out and budget > failed_budget.get(rem, 0):
                failed_budget[rem] = budget
            return False

        # Dominance rule 3: any ready node with tail[i] == budget MUST be scheduled now.
        forced_mask = 0
        forced_cnt = 0
        free_nodes: list[int] = []
        for i in node_priority:
            bit = 1 << i
            if not (ready_mask & bit):
                continue
            if tail[i] > budget:
                if budget > failed_budget.get(rem, 0):
                    failed_budget[rem] = budget
                return False
            if tail[i] == budget:
                forced_mask |= bit
                forced_cnt += 1
            else:
                free_nodes.append(i)

        if forced_cnt > k:
            if budget > failed_budget.get(rem, 0):
                failed_budget[rem] = budget
            return False

        slots = k - forced_cnt
        if slots == 0:
            path.append(forced_mask)
            if can_finish(rem ^ forced_mask, budget - 1, path):
                return True
            path.pop()
            if not timed_out and budget > failed_budget.get(rem, 0):
                failed_budget[rem] = budget
            return False

        # Dominance rule 4 (Symmetry breaking): group free ready nodes by identical (succ_mask[i] & rem)
        groups_dict: dict[int, list[int]] = {}
        for i in free_nodes:
            sig = succ_mask[i] & rem
            if sig not in groups_dict:
                groups_dict[sig] = [i]
            else:
                groups_dict[sig].append(i)
        groups = list(groups_dict.values())

        # Prefix masks per group (taking 0..len(g) nodes from each group in canonical order)
        group_prefixes: list[list[int]] = []
        for g in groups:
            prefs = [0]
            acc = 0
            for node in g:
                acc |= 1 << node
                prefs.append(acc)
            group_prefixes.append(prefs)

        # Suffix sum of max available nodes in remaining groups
        num_g = len(groups)
        suffix_cap = [0] * (num_g + 1)
        for idx in range(num_g - 1, -1, -1):
            suffix_cap[idx] = suffix_cap[idx + 1] + len(groups[idx])

        def choose_groups(g_idx: int, slots_left: int, acc_mask: int) -> bool:
            if slots_left == 0:
                chosen = forced_mask | acc_mask
                path.append(chosen)
                if can_finish(rem ^ chosen, budget - 1, path):
                    return True
                path.pop()
                return False
            if g_idx == num_g or suffix_cap[g_idx] < slots_left or timed_out:
                return False

            g_len = len(groups[g_idx])
            max_take = min(g_len, slots_left)
            min_take = max(0, slots_left - suffix_cap[g_idx + 1])
            prefs = group_prefixes[g_idx]
            # Try taking MORE from higher-priority groups first
            for take in range(max_take, min_take - 1, -1):
                if choose_groups(g_idx + 1, slots_left - take, acc_mask | prefs[take]):
                    return True
                if timed_out:
                    return False
            return False

        if choose_groups(0, slots, 0):
            return True

        if not timed_out and budget > failed_budget.get(rem, 0):
            failed_budget[rem] = budget
        return False

    # Iterative deepening from root_lb up to best_ub - 1
    proven_lb = root_lb
    for target in range(root_lb, best_ub):
        sol_path: list[int] = []
        if can_finish(full_mask, target, sol_path):
            best_sems = tuple(
                tuple(topo[i] for i in range(n) if (mask & (1 << i)))
                for mask in sol_path
            )
            best_ub = target
            proven_lb = target
            return ScheduleResult(
                status="optimal",
                semesters=best_sems,
                total_semesters=best_ub,
                lb=proven_lb,
                ub=best_ub,
                gap=0.0,
                runtime_ms=(time.perf_counter() - t0) * 1000.0,
                algorithm="branch_and_bound",
                stop_reason="exact_bnb_optimal",
                nodes_explored=nodes_explored,
            )
        if timed_out:
            return ScheduleResult(
                status="feasible",
                semesters=best_sems,
                total_semesters=best_ub,
                lb=proven_lb,
                ub=best_ub,
                gap=_compute_gap(proven_lb, best_ub),
                runtime_ms=(time.perf_counter() - t0) * 1000.0,
                algorithm="branch_and_bound",
                stop_reason="time_limit_reached",
                nodes_explored=nodes_explored,
            )
        proven_lb = target + 1

    # Proved target = best_ub - 1 is impossible -> best_ub is optimal!
    return ScheduleResult(
        status="optimal",
        semesters=best_sems,
        total_semesters=best_ub,
        lb=best_ub,
        ub=best_ub,
        gap=0.0,
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm="branch_and_bound",
        stop_reason="exact_bnb_proved_ub_optimal",
        nodes_explored=nodes_explored,
    )


def _solve_general_bnb_on_compiled(
    sub: _CompiledSubproblem,
    constraints: ScheduleConstraints,
    best_ub_in: int | None,
    deadline: float,
    root_lb: int,
    attempts: int,
) -> tuple[list[tuple[str, ...]] | None, int, bool, int]:
    """Run constrained B&B on a compiled subproblem.

    Returns (best_semesters_or_None, proven_lb, timed_out, nodes_explored).
    """
    full_mask = sub.full_mask
    if full_mask == 0:
        return [], 0, False, 1

    if best_ub_in is not None and root_lb >= best_ub_in:
        return None, root_lb, False, 1

    # Initial heuristic UB for this subproblem
    heur_sems = _run_list_on_compiled(sub, constraints)
    best_sems: list[tuple[str, ...]] | None = None
    best_ub = best_ub_in
    if heur_sems is not None:
        if best_ub is None or len(heur_sems) < best_ub:
            best_sems = heur_sems
            best_ub = len(heur_sems)

    if best_ub is not None and root_lb < best_ub:
        shorter = _shorten(sub, constraints, best_ub, root_lb, attempts, deadline)
        if shorter is not None:
            best_sems = shorter
            best_ub = len(shorter)

    if best_ub is not None and root_lb >= best_ub:
        return best_sems, root_lb, False, 1

    items = sub.items
    max_courses = constraints.max_courses
    max_credits = constraints.max_credits
    max_min_term = max((it.min_term for it in items), default=1)
    max_allowed_term = max_min_term + 2 * len(items) + 4

    nodes_explored = 0
    timed_out = False
    any_truncated = False
    # visited[(rem_mask, term_parity)] = earliest term already explored (completely, without timeout/truncation)
    visited: dict[tuple[int, TermParity], tuple[int, int]] = {}

    def generate_maximal_subsets(
        rem_mask: int,
        term: int,
        cur_p: TermParity,
    ) -> tuple[list[int], bool]:
        """Generate maximal valid bitmasks of items schedulable in `term`, plus truncated flag."""
        nonlocal timed_out
        tail_p = sub.tail_by_parity[cur_p]
        ready_items: list[tuple[int, int, int, int]] = []  # (item_idx, pack_mask, pack_size, pack_credits)
        mask = rem_mask
        while mask:
            lsb = mask & -mask
            i = lsb.bit_length() - 1
            mask ^= lsb
            pack = _coreq_pack_for_item(sub, i, rem_mask, term, cur_p)
            if pack is None:
                continue
            p_size = 0
            p_credits = 0
            pm = pack
            while pm:
                plsb = pm & -pm
                j = plsb.bit_length() - 1
                pm ^= plsb
                p_size += items[j].size
                p_credits += items[j].credits
            if max_courses is not None and p_size > max_courses:
                continue
            if max_credits is not None and p_credits > max_credits:
                continue
            ready_items.append((i, pack, p_size, p_credits))

        if not ready_items:
            return [], False

        ready_items.sort(
            key=lambda entry: (
                -tail_p[entry[0]],
                -len(sub.strict_succ[entry[0]]),
                -items[entry[0]].credits,
                entry[0],
            )
        )

        # Quick shortcut: if ALL ready items fit together, taking all strictly dominates!
        all_mask = 0
        for _, pack, _, _ in ready_items:
            all_mask |= pack
        all_size = 0
        all_credits = 0
        am = all_mask
        while am:
            lsb = am & -am
            j = lsb.bit_length() - 1
            am ^= lsb
            all_size += items[j].size
            all_credits += items[j].credits
        if (max_courses is None or all_size <= max_courses) and (
            max_credits is None or all_credits <= max_credits
        ):
            return [all_mask], False

        # Backtrack to enumerate maximal feasible subsets; explicitly flag if capped or timed out
        results: list[int] = []
        seen_masks: set[int] = set()
        k_len = len(ready_items)
        truncated = False
        subset_steps = 0

        def dfs_subset(idx: int, cur_mask: int, cur_sz: int, cur_cr: int) -> None:
            nonlocal truncated, subset_steps, timed_out
            if truncated or timed_out:
                return
            subset_steps += 1
            if (subset_steps & 511) == 0 and time.perf_counter() >= deadline:
                timed_out = True
                truncated = True
                return
            if len(results) >= 512:
                truncated = True
                return
            if idx == k_len:
                if cur_mask == 0 or cur_mask in seen_masks:
                    return
                # Verify maximality: no unpicked ready item's pack can still be added
                for _ri, pack, _, _ in ready_items:
                    if (pack & cur_mask) == pack:
                        continue
                    delta = pack & ~cur_mask
                    ds, dc = 0, 0
                    dm = delta
                    while dm:
                        lsb = dm & -dm
                        j = lsb.bit_length() - 1
                        dm ^= lsb
                        ds += items[j].size
                        dc += items[j].credits
                    if (max_courses is None or cur_sz + ds <= max_courses) and (
                        max_credits is None or cur_cr + dc <= max_credits
                    ):
                        return
                seen_masks.add(cur_mask)
                results.append(cur_mask)
                return

            _ri, pack, _, _ = ready_items[idx]
            if (pack & cur_mask) == pack:
                dfs_subset(idx + 1, cur_mask, cur_sz, cur_cr)
                return

            delta = pack & ~cur_mask
            ds, dc = 0, 0
            dm = delta
            while dm:
                lsb = dm & -dm
                j = lsb.bit_length() - 1
                dm ^= lsb
                ds += items[j].size
                dc += items[j].credits

            if (max_courses is None or cur_sz + ds <= max_courses) and (
                max_credits is None or cur_cr + dc <= max_credits
            ):
                dfs_subset(idx + 1, cur_mask | delta, cur_sz + ds, cur_cr + dc)
            dfs_subset(idx + 1, cur_mask, cur_sz, cur_cr)

        dfs_subset(0, 0, 0, 0)
        return results, truncated

    path: list[int] = []

    def dfs(rem_mask: int, term: int, empty_streak: int) -> None:
        nonlocal best_sems, best_ub, nodes_explored, timed_out, any_truncated
        if timed_out:
            return
        if rem_mask == 0:
            total = term - 1
            if best_ub is None or total < best_ub:
                best_ub = total
                sems_built: list[tuple[str, ...]] = []
                for m_bits in path:
                    t_courses: list[str] = []
                    cm = m_bits
                    while cm:
                        lsb = cm & -cm
                        j = lsb.bit_length() - 1
                        cm ^= lsb
                        t_courses.extend(items[j].courses)
                    sems_built.append(tuple(t_courses))
                best_sems = sems_built
            return

        if term > max_allowed_term:
            return

        nodes_explored += 1
        if (nodes_explored & 255) == 0 and time.perf_counter() >= deadline:
            timed_out = True
            return

        lb_rem = _admissible_lb_general(sub, rem_mask, term, constraints)
        if best_ub is not None and (term - 1) + lb_rem >= best_ub:
            return

        cur_p = _term_parity(term, constraints.start_term_parity)
        state_key = (rem_mask, cur_p)
        cur_ub_val = best_ub if best_ub is not None else 10**9
        prev = visited.get(state_key)
        if prev is not None and prev[0] <= term and prev[1] >= cur_ub_val:
            return

        subsets, truncated = generate_maximal_subsets(rem_mask, term, cur_p)
        if truncated:
            any_truncated = True
        if not subsets:
            if term > max_min_term and empty_streak >= 1:
                return
            path.append(0)
            dfs(rem_mask, term + 1, empty_streak + 1)
            path.pop()
        else:
            for chosen in subsets:
                path.append(chosen)
                dfs(rem_mask ^ chosen, term + 1, 0)
                path.pop()
                if timed_out:
                    return
                if best_ub is not None and (term - 1) + lb_rem >= best_ub:
                    break

        if not timed_out and not truncated:
            visited[state_key] = (term, best_ub if best_ub is not None else 10**9)

    dfs(full_mask, 1, 0)

    incomplete = timed_out or any_truncated
    if incomplete:
        return best_sems, root_lb, True, nodes_explored
    if best_sems is None:
        return None, best_ub if best_ub is not None else root_lb, False, nodes_explored
    return best_sems, len(best_sems), False, nodes_explored


def schedule_branch_and_bound(
    curriculum: Curriculum,
    constraints: ScheduleConstraints,
    passed: AbstractSet[str] = frozenset(),
    time_limit_s: float = 5.0,
) -> ScheduleResult:
    """T3/F3: Exact Branch & Bound with simultaneous elective selection and M4 metadata."""
    passed_set = set(passed) & set(curriculum.course_map().keys())
    res = _follow_standard_plan(
        curriculum, constraints, passed_set, _branch_and_bound(curriculum, constraints, passed_set, time_limit_s)
    )
    return _with_quota_warning(curriculum, passed_set, res)


def _branch_and_bound(
    curriculum: Curriculum,
    constraints: ScheduleConstraints,
    passed_set: set[str],
    time_limit_s: float,
) -> ScheduleResult:
    t0 = time.perf_counter()
    if constraints.max_courses is not None and constraints.max_courses <= 0:
        if any(c.code not in passed_set for c in curriculum.courses):
            return _infeasible_result("branch_and_bound", t0, "Số môn tối đa mỗi kỳ phải >= 1.")
    if constraints.max_credits is not None and constraints.max_credits <= 0:
        if any(c.code not in passed_set for c in curriculum.courses):
            return _infeasible_result("branch_and_bound", t0, "Số tín chỉ tối đa mỗi kỳ phải >= 1.")

    mandatory, group_specs, err = _prepare_elective_options(curriculum, passed_set, constraints)
    if err is not None:
        return _infeasible_result("branch_and_bound", t0, err)

    mandatory_sub, err_m = _compile_subproblem(curriculum, mandatory, constraints)
    if err_m is not None or mandatory_sub is None:
        return _infeasible_result("branch_and_bound", t0, err_m or "Không khả thi.")

    if not group_specs:
        if not mandatory:
            return _empty_result("branch_and_bound", t0)
        # Fast path for pure P | prec, p_j=1 | C_max
        if _is_pure_unit_dag(curriculum, mandatory, constraints):
            active_list = [c.code for c in curriculum.courses if c.code in mandatory]
            return _solve_pure_unit_bnb(curriculum, active_list, constraints.max_courses, t0, time_limit_s)

        sems, proven_lb, timed_out, nodes = _solve_general_bnb_on_compiled(
            mandatory_sub,
            constraints,
            None,
            t0 + time_limit_s,
            _root_lb(mandatory_sub, constraints, curriculum),
            attempts=60,
        )
        if sems is None:
            if timed_out:
                return ScheduleResult(
                    status="timeout",
                    semesters=(),
                    total_semesters=0,
                    lb=proven_lb,
                    ub=None,
                    gap=None,
                    runtime_ms=(time.perf_counter() - t0) * 1000.0,
                    algorithm="branch_and_bound",
                    stop_reason="time_limit_no_incumbent",
                    nodes_explored=nodes,
                )
            return _infeasible_result(
                "branch_and_bound", t0, "Không tồn tại lịch hợp lệ thỏa mãn ràng buộc.", nodes
            )
        total = len(sems)
        status: SolveStatus = "optimal" if (not timed_out or proven_lb >= total) else "feasible"
        lb_out = total if status == "optimal" else proven_lb
        return ScheduleResult(
            status=status,
            semesters=tuple(sems),
            total_semesters=total,
            lb=lb_out,
            ub=total,
            gap=_compute_gap(lb_out, total),
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            algorithm="branch_and_bound",
            stop_reason="exact_bnb_optimal" if status == "optimal" else "time_limit_reached",
            nodes_explored=nodes,
        )

    # Simultaneous elective group selection (G_j, m_j)
    deadline = t0 + time_limit_s
    global_lb = _global_elective_lb(curriculum, mandatory_sub, group_specs, constraints)

    # Seed best incumbent from list heuristic
    heur_res = _list_heuristic(curriculum, constraints, passed_set)
    best_sems: tuple[tuple[str, ...], ...] | None = (
        heur_res.semesters if heur_res.status in ("optimal", "feasible") else None
    )
    best_ub: int | None = heur_res.total_semesters if best_sems is not None else None
    total_nodes = 0

    if best_ub is not None and global_lb >= best_ub:
        return ScheduleResult(
            status="optimal",
            semesters=best_sems or (),
            total_semesters=best_ub,
            lb=best_ub,
            ub=best_ub,
            gap=0.0,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            algorithm="branch_and_bound",
            stop_reason="global_lb_equals_ub",
            nodes_explored=1,
        )

    any_timed_out = False
    combo_lbs: list[int] = []

    def selections() -> Iterator[set[str]]:
        """Every selection; with quotas in credits, those with the fewest credits come first."""

        def every(fewest_credits: bool) -> Iterator[set[str]]:
            return _iter_elective_selections(
                curriculum, passed_set, mandatory, group_specs, constraints.use_coreqs, deadline=deadline,
                min_terms=constraints.min_term_for_course, fewest_credits=fewest_credits,
            )

        if not any(spec.by_credits for spec in group_specs):
            yield from every(False)
            return
        light = set()
        for active in itertools.islice(every(True), _MAX_SELECTIONS // 2):
            light.add(frozenset(active))
            yield active
        yield from (active for active in every(False) if active not in light)

    # Compile the valid selections (every quota met, no spare course) up to the budget, best bound first.
    compiled_candidates: list[tuple[int, int, _CompiledSubproblem]] = []
    tried = 0
    exhaustive = True
    try:
        for active_set in selections():
            if tried >= _MAX_SELECTIONS:
                exhaustive = False
                break
            tried += 1
            sub, err_c = _compile_subproblem(curriculum, active_set, constraints)
            if err_c is not None or sub is None:
                continue
            c_lb = _root_lb(sub, constraints, curriculum)
            compiled_candidates.append((c_lb, sub.total_credits, sub))
    except _SelectionTimeout:
        exhaustive = False
        any_timed_out = True
    if exhaustive and tried == 0:
        return _infeasible_result("branch_and_bound", t0, _NO_SELECTION)

    compiled_candidates.sort(key=lambda x: (x[0], x[1]))

    # Look for a shorter schedule over many selections before searching any single one to the end.
    if best_ub is not None:
        quick = min(deadline, time.perf_counter() + 0.3 * time_limit_s)
        for c_lb, _cr, sub in compiled_candidates:
            if best_ub <= global_lb or time.perf_counter() >= quick:
                break
            shorter = _shorten(sub, constraints, best_ub, c_lb, 12, quick)
            if shorter is not None:
                best_sems = tuple(shorter)
                best_ub = len(shorter)

    for idx, (c_lb, _cr, sub) in enumerate(compiled_candidates):
        if time.perf_counter() >= deadline:
            any_timed_out = True
            combo_lbs.extend(lb for lb, _, _ in compiled_candidates[idx:])
            break
        if best_ub is not None and c_lb >= best_ub:
            combo_lbs.append(c_lb)
            continue

        sems_c, lb_c, to_c, nodes_c = _solve_general_bnb_on_compiled(
            sub, constraints, best_ub, deadline, c_lb, attempts=0
        )
        total_nodes += nodes_c
        combo_lbs.append(lb_c)
        if sems_c is not None and (best_ub is None or len(sems_c) < best_ub):
            best_sems = tuple(sems_c)
            best_ub = len(sems_c)
        if to_c:
            any_timed_out = True
            # The sets not examined yet may still be shorter: their own bounds count too.
            combo_lbs.extend(lb for lb, _, _ in compiled_candidates[idx + 1 :])
            break

    if best_sems is None or best_ub is None:
        if any_timed_out or not exhaustive:
            return ScheduleResult(
                status="timeout",
                semesters=(),
                total_semesters=0,
                lb=global_lb,
                ub=None,
                gap=None,
                runtime_ms=(time.perf_counter() - t0) * 1000.0,
                algorithm="branch_and_bound",
                stop_reason="time_limit_or_combo_budget_no_incumbent",
                nodes_explored=total_nodes,
            )
        return _infeasible_result(
            "branch_and_bound",
            t0,
            "Không có tổ hợp môn tự chọn nào thỏa mãn ràng buộc.",
            total_nodes,
        )

    if exhaustive and not any_timed_out:
        final_lb = best_ub
        final_status: SolveStatus = "optimal"
        stop_reason = "exact_simultaneous_electives_optimal"
    else:
        final_lb = max(global_lb, min(combo_lbs) if (exhaustive and combo_lbs) else global_lb)
        if final_lb >= best_ub:
            final_lb = best_ub
            final_status = "optimal"
            stop_reason = "global_lb_proved_optimal"
        else:
            final_status = "feasible"
            stop_reason = "time_limit_or_combo_budget_reached"

    return ScheduleResult(
        status=final_status,
        semesters=best_sems,
        total_semesters=best_ub,
        lb=final_lb,
        ub=best_ub,
        gap=_compute_gap(final_lb, best_ub),
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm="branch_and_bound",
        stop_reason=stop_reason,
        nodes_explored=total_nodes,
    )
