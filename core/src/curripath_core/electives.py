from __future__ import annotations

import math
import time
from collections import deque
from dataclasses import replace
from typing import AbstractSet

from .graph import topo_sort_kahn
from .ilp import solve_cover_ilp
from .models import Course, Curriculum, SkillCoverResult, SolveStatus


def _compute_gap(lb: float, ub: float | None) -> float | None:
    if ub is None:
        return None
    if ub == 0.0:
        return 0.0
    return max(0.0, (ub - lb) / max(1e-9, abs(ub)))


def _prepare_wsc(
    curriculum: Curriculum,
    target_skills: AbstractSet[str],
    passed: AbstractSet[str],
    electives_only: bool,
) -> tuple[frozenset[str], frozenset[str], list[str], list[Course], list[int]]:
    """Return (already_covered, uncoverable, coverable_skills_list, candidates, candidate_masks)."""
    cmap = curriculum.course_map()
    passed_set = set(passed) & set(cmap.keys())
    target_set = {s.strip() for s in target_skills if s.strip()}

    already_covered = frozenset(
        s for c in curriculum.courses if c.code in passed_set for s in c.skills if s in target_set
    )
    rem_target = target_set - already_covered

    pool: list[Course] = []
    for c in curriculum.courses:
        if c.code in passed_set:
            continue
        if electives_only and c.elective_group is None:
            continue
        if any(s in rem_target for s in c.skills):
            pool.append(c)

    union_skills = {s for c in pool for s in c.skills if s in rem_target}
    coverable = sorted(union_skills)
    uncoverable = frozenset(rem_target - union_skills)
    skill_idx = {s: i for i, s in enumerate(coverable)}

    candidates: list[Course] = []
    masks: list[int] = []
    for c in pool:
        mask = 0
        for s in c.skills:
            idx = skill_idx.get(s)
            if idx is not None:
                mask |= 1 << idx
        if mask:
            candidates.append(c)
            masks.append(mask)

    return already_covered, uncoverable, coverable, candidates, masks


def _fractional_density_lb(
    uncovered_mask: int,
    candidates: list[Course],
    masks: list[int],
    available_indices: list[int],
) -> float:
    """Admissible LP-style density lower bound for Weighted Set Cover on `uncovered_mask`.

    For every feasible cover S of U:
      sum_{c in S} w(c) = sum_{c in S} sum_{s in K(c) & U} w(c)/|K(c) & U|
                        >= sum_{s in U} min_{c covers s} w(c)/|K(c) & U|.
    """
    if uncovered_mask == 0:
        return 0.0
    ratios: list[tuple[int, float]] = []
    for idx in available_indices:
        ov = masks[idx] & uncovered_mask
        if ov:
            ratios.append((ov, candidates[idx].credits / ov.bit_count()))

    lb = 0.0
    m = uncovered_mask
    while m:
        lsb = m & -m
        m ^= lsb
        best_r = math.inf
        for ov, r in ratios:
            if ov & lsb and r < best_r:
                best_r = r
        if math.isinf(best_r):
            return math.inf
        lb += best_r
    return lb


def recommend_electives_greedy(
    curriculum: Curriculum,
    target_skills: AbstractSet[str],
    passed: AbstractSet[str] = frozenset(),
    electives_only: bool = True,
) -> SkillCoverResult:
    """T6: Chvatal (1979) greedy H(d)-approximation for Weighted Set Cover."""
    t0 = time.perf_counter()
    already_covered, uncoverable, coverable, candidates, masks = _prepare_wsc(
        curriculum, target_skills, passed, electives_only
    )
    all_covered = already_covered | frozenset(coverable)
    if not coverable:
        return SkillCoverResult(
            status="optimal",
            selected_courses=(),
            total_credits=0,
            covered_skills=all_covered,
            uncoverable_skills=uncoverable,
            lb=0.0,
            ub=0.0,
            gap=0.0,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            algorithm="chvatal_greedy",
        )

    uncovered = (1 << len(coverable)) - 1
    avail = list(range(len(candidates)))
    root_lb = float(math.ceil(_fractional_density_lb(uncovered, candidates, masks, avail) - 1e-9))

    selected: list[str] = []
    total_credits = 0
    used: set[int] = set()

    while uncovered:
        best_idx = -1
        best_key: tuple[float, int, str] | None = None
        for idx in avail:
            if idx in used:
                continue
            gain = (masks[idx] & uncovered).bit_count()
            if gain == 0:
                continue
            key = (candidates[idx].credits / gain, candidates[idx].credits, candidates[idx].code)
            if best_key is None or key < best_key:
                best_key = key
                best_idx = idx
        if best_idx == -1:
            break
        used.add(best_idx)
        selected.append(candidates[best_idx].code)
        total_credits += candidates[best_idx].credits
        uncovered &= ~masks[best_idx]

    ub = float(total_credits)
    lb = min(root_lb, ub)
    status: SolveStatus = "optimal" if lb >= ub else "feasible"
    return SkillCoverResult(
        status=status,
        selected_courses=tuple(selected),
        total_credits=total_credits,
        covered_skills=all_covered,
        uncoverable_skills=uncoverable,
        lb=lb,
        ub=ub,
        gap=_compute_gap(lb, ub),
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm="chvatal_greedy",
    )


def recommend_electives_exact(
    curriculum: Curriculum,
    target_skills: AbstractSet[str],
    passed: AbstractSet[str] = frozenset(),
    electives_only: bool = True,
    time_limit_s: float = 5.0,
) -> SkillCoverResult:
    """T6: Exact self-implemented bitmask Branch & Bound for Weighted Set Cover."""
    t0 = time.perf_counter()
    already_covered, uncoverable, coverable, raw_cands, raw_masks = _prepare_wsc(
        curriculum, target_skills, passed, electives_only
    )
    all_covered = already_covered | frozenset(coverable)
    if not coverable:
        return SkillCoverResult(
            status="optimal",
            selected_courses=(),
            total_credits=0,
            covered_skills=all_covered,
            uncoverable_skills=uncoverable,
            lb=0.0,
            ub=0.0,
            gap=0.0,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            algorithm="exact_bnb",
        )

    # Dominance filtering: drop candidate i if some candidate j covers a superset with <= credits
    keep_indices: list[int] = []
    for i in range(len(raw_cands)):
        dominated = False
        mi = raw_masks[i]
        ci = raw_cands[i].credits
        for j in range(len(raw_cands)):
            if i == j:
                continue
            mj = raw_masks[j]
            cj = raw_cands[j].credits
            if (mi & mj) == mi and (cj < ci or (cj == ci and (mj != mi or j < i))):
                dominated = True
                break
        if not dominated:
            keep_indices.append(i)

    candidates = [raw_cands[i] for i in keep_indices]
    masks = [raw_masks[i] for i in keep_indices]
    full_mask = (1 << len(coverable)) - 1
    all_avail = list(range(len(candidates)))

    # Initial UB via Chvatal greedy
    greedy = recommend_electives_greedy(curriculum, target_skills, passed=passed, electives_only=electives_only)
    best_cost = greedy.total_credits
    best_sel = list(greedy.selected_courses)
    root_lb = float(math.ceil(_fractional_density_lb(full_mask, candidates, masks, all_avail) - 1e-9))

    if root_lb >= best_cost:
        return SkillCoverResult(
            status="optimal",
            selected_courses=tuple(best_sel),
            total_credits=best_cost,
            covered_skills=all_covered,
            uncoverable_skills=uncoverable,
            lb=float(best_cost),
            ub=float(best_cost),
            gap=0.0,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            algorithm="exact_bnb",
        )

    deadline = t0 + time_limit_s
    timed_out = False
    nodes = 0

    def dfs(uncovered: int, cur_cost: int, avail: list[int], chosen: list[str]) -> None:
        nonlocal best_cost, best_sel, timed_out, nodes
        if timed_out or cur_cost >= best_cost:
            return
        if uncovered == 0:
            best_cost = cur_cost
            best_sel = list(chosen)
            return

        nodes += 1
        if (nodes & 255) == 0 and time.perf_counter() >= deadline:
            timed_out = True
            return

        # Filter available candidates that still cover at least one uncovered skill
        active = [idx for idx in avail if (masks[idx] & uncovered) != 0]

        # Unit propagation: any skill covered by 0 candidates -> infeasible; by 1 candidate -> forced!
        forced_added: list[str] = []
        while uncovered:
            # Find skill with minimum covering count
            min_cnt = len(active) + 1
            pivot_bit = 0
            pivot_cands: list[int] = []
            m = uncovered
            while m:
                lsb = m & -m
                m ^= lsb
                cov = [idx for idx in active if masks[idx] & lsb]
                cnt = len(cov)
                if cnt == 0:
                    return
                if cnt < min_cnt:
                    min_cnt = cnt
                    pivot_bit = lsb
                    pivot_cands = cov
                    if cnt == 1:
                        break
            if min_cnt == 1:
                f_idx = pivot_cands[0]
                cur_cost += candidates[f_idx].credits
                if cur_cost >= best_cost:
                    return
                forced_added.append(candidates[f_idx].code)
                uncovered &= ~masks[f_idx]
                active = [idx for idx in active if idx != f_idx and (masks[idx] & uncovered) != 0]
            else:
                break

        if uncovered == 0:
            best_cost = cur_cost
            best_sel = chosen + forced_added
            return

        # Admissible fractional density lower bound
        lb_rem = _fractional_density_lb(uncovered, candidates, masks, active)
        if math.isinf(lb_rem) or cur_cost + math.ceil(lb_rem - 1e-9) >= best_cost:
            return

        # Branch on candidates covering `pivot_bit`, ordered by best cost/gain ratio
        pivot_cands.sort(
            key=lambda idx: (
                candidates[idx].credits / (masks[idx] & uncovered).bit_count(),
                candidates[idx].credits,
                candidates[idx].code,
            )
        )
        base_chosen = chosen + forced_added
        remaining_avail = list(active)
        for pick in pivot_cands:
            remaining_avail.remove(pick)
            dfs(
                uncovered & ~masks[pick],
                cur_cost + candidates[pick].credits,
                remaining_avail,
                base_chosen + [candidates[pick].code],
            )
            if timed_out:
                return

    dfs(full_mask, 0, all_avail, [])

    if timed_out:
        lb_out = min(root_lb, float(best_cost))
        status: SolveStatus = "optimal" if lb_out >= best_cost else "feasible"
    else:
        lb_out = float(best_cost)
        status = "optimal"

    return SkillCoverResult(
        status=status,
        selected_courses=tuple(best_sel),
        total_credits=best_cost,
        covered_skills=all_covered,
        uncoverable_skills=uncoverable,
        lb=lb_out,
        ub=float(best_cost),
        gap=_compute_gap(lb_out, float(best_cost)),
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm="exact_bnb",
    )


def recommend_electives_ilp(
    curriculum: Curriculum,
    target_skills: AbstractSet[str],
    passed: AbstractSet[str] = frozenset(),
    electives_only: bool = True,
    time_limit_s: float = 5.0,
) -> SkillCoverResult:
    """T6: Exact minimum-credit cover by 0-1 integer programming (LP-based branch and bound)."""
    t0 = time.perf_counter()
    _, _, coverable, candidates, masks = _prepare_wsc(curriculum, target_skills, passed, electives_only)
    greedy = recommend_electives_greedy(
        curriculum, target_skills, passed=passed, electives_only=electives_only
    )
    if not coverable:
        return replace(greedy, algorithm="ilp", lp_bound=0.0)

    index = {c.code: i for i, c in enumerate(candidates)}
    res = solve_cover_ilp(
        weights=[c.credits for c in candidates],
        rows=[[i for i, mask in enumerate(masks) if mask >> e & 1] for e in range(len(coverable))],
        incumbent=[index[code] for code in greedy.selected_courses],
        deadline=t0 + time_limit_s,
    )
    lb, ub = float(res.lower_bound), float(res.cost)
    return replace(
        greedy,
        status="optimal" if lb >= ub else "feasible",
        selected_courses=tuple(candidates[i].code for i in res.selected),
        total_credits=res.cost,
        lb=lb,
        ub=ub,
        gap=_compute_gap(lb, ub),
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        algorithm="ilp",
        lp_bound=float(res.lp_value),
        nodes_explored=res.nodes,
    )


def missing_prerequisites(
    curriculum: Curriculum,
    selected: AbstractSet[str],
    passed: AbstractSet[str] = frozenset(),
) -> list[str]:
    """Return transitively required unpassed prerequisites for `selected` in topological order."""
    cmap = curriculum.course_map()
    passed_set = set(passed) & set(cmap.keys())
    selected_set = set(selected) & set(cmap.keys())

    needed: set[str] = set()
    queue: deque[str] = deque(selected_set)
    visited = set(selected_set)
    while queue:
        code = queue.popleft()
        for p in cmap[code].prereqs:
            if p in cmap and p not in passed_set and p not in visited:
                visited.add(p)
                if p not in selected_set:
                    needed.add(p)
                queue.append(p)

    if not needed:
        return []
    needed_list = [c.code for c in curriculum.courses if c.code in needed]
    edges = [
        (p, code)
        for code in needed_list
        for p in cmap[code].prereqs
        if p in needed
    ]
    return topo_sort_kahn(needed_list, edges)
