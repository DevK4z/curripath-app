"""Multi-objective semester scheduling and Pareto frontier computation.

Each valid schedule is evaluated on three objectives:
1. Total semesters H (minimize).
2. Credit load imbalance across semesters — either population standard deviation
   sigma or range max_h tc(h) - min_h tc(h) (minimize).
3. Early-preference score sum_c pref(c) * (H + 1 - s(c)) (maximize).

Point `a` Pareto-dominates point `b` iff `a` is no worse than `b` on all three
objectives and strictly better on at least one. Candidate schedules are produced
by combining multiple list-scheduling priority rules, effective semester-load
sweeps, alternative elective selections, and constraint-preserving local search
(moves and swaps that preserve prerequisites, corequisites, term parity,
earliest-term constraints, and k / L caps), then filtered via non-dominated
sorting.
"""

from __future__ import annotations

import itertools
import math
import random
import time
from dataclasses import replace
from typing import AbstractSet, Callable, Mapping, Sequence

from .models import (
    BalanceMetric,
    Course,
    Curriculum,
    ParetoFrontierResult,
    ParetoPoint,
    ScheduleConstraints,
)
from .scheduling import (
    _CompiledSubproblem,
    _compile_subproblem,
    _coreq_pack_for_item,
    _iter_elective_selections,
    _prepare_elective_options,
    _SelectionTimeout,
    _term_parity,
    schedule_branch_and_bound,
    schedule_list_heuristic,
)

_OBJ_DECIMALS = 6
_EMPTY_WARNING = "Không tìm thấy lộ trình hợp lệ với ràng buộc hiện tại."


def _validate_preferences(
    cmap: Mapping[str, Course],
    preferences: Mapping[str, float] | None,
) -> dict[str, float]:
    if not preferences:
        return {}
    cleaned: dict[str, float] = {}
    for code, raw in preferences.items():
        if code not in cmap:
            raise ValueError(f"Học phần '{code}' không thuộc chương trình đào tạo.")
        val = float(raw)
        if not math.isfinite(val):
            raise ValueError(f"Trọng số sở thích của '{code}' phải là số hữu hạn.")
        if val != 0.0:
            cleaned[code] = val
    return cleaned


def _strip_trailing_empty(semesters: tuple[tuple[str, ...], ...]) -> tuple[tuple[str, ...], ...]:
    end = len(semesters)
    while end > 0 and not semesters[end - 1]:
        end -= 1
    return semesters[:end]


def evaluate_schedule(
    curriculum: Curriculum,
    semesters: tuple[tuple[str, ...], ...],
    preferences: Mapping[str, float] | None = None,
    balance_metric: BalanceMetric = "std",
    strategy: str = "custom",
) -> ParetoPoint:
    """Evaluate a schedule tuple on (H, credit imbalance, preference score)."""
    cmap = curriculum.course_map()
    prefs = _validate_preferences(cmap, preferences)
    trimmed = _strip_trailing_empty(semesters)
    total_semesters = len(trimmed)
    if total_semesters == 0:
        return ParetoPoint(
            semesters=(),
            total_semesters=0,
            credit_imbalance=0.0,
            credit_std=0.0,
            credit_range=0,
            preference_score=0.0,
            per_term_credits=(),
            strategy=strategy,
        )

    loads = tuple(sum(cmap[code].credits for code in sem) for sem in trimmed)
    mean = sum(loads) / total_semesters
    variance = sum((x - mean) ** 2 for x in loads) / total_semesters
    credit_std = round(math.sqrt(variance), _OBJ_DECIMALS)
    credit_range = max(loads) - min(loads)
    imbalance = credit_std if balance_metric == "std" else float(credit_range)

    pref_score = 0.0
    if prefs:
        for term, sem in enumerate(trimmed, start=1):
            weight = total_semesters + 1 - term
            for code in sem:
                w = prefs.get(code)
                if w is not None:
                    pref_score += w * weight
    pref_score = round(pref_score, _OBJ_DECIMALS)

    return ParetoPoint(
        semesters=trimmed,
        total_semesters=total_semesters,
        credit_imbalance=imbalance,
        credit_std=credit_std,
        credit_range=credit_range,
        preference_score=pref_score,
        per_term_credits=loads,
        strategy=strategy,
    )


def dominates(a: ParetoPoint, b: ParetoPoint) -> bool:
    """Return True iff `a` Pareto-dominates `b` (min H, min imbalance, max preference)."""
    no_worse = (
        a.total_semesters <= b.total_semesters
        and a.credit_imbalance <= b.credit_imbalance
        and a.preference_score >= b.preference_score
    )
    if not no_worse:
        return False
    return (
        a.total_semesters < b.total_semesters
        or a.credit_imbalance < b.credit_imbalance
        or a.preference_score > b.preference_score
    )


def _objective_key(point: ParetoPoint) -> tuple[int, float, float]:
    return (point.total_semesters, point.credit_imbalance, -point.preference_score)


def non_dominated_filter(points: Sequence[ParetoPoint]) -> tuple[ParetoPoint, ...]:
    """Deduplicate identical objective vectors and keep only mutually non-dominated points."""
    dedup: dict[tuple[int, float, float], ParetoPoint] = {}
    for p in points:
        key = _objective_key(p)
        existing = dedup.get(key)
        if existing is None or (p.credit_range, p.semesters) < (existing.credit_range, existing.semesters):
            dedup[key] = p

    unique = sorted(dedup.values(), key=_objective_key)
    frontier: list[ParetoPoint] = []
    for candidate in unique:
        if any(dominates(kept, candidate) for kept in frontier):
            continue
        frontier.append(candidate)
    return tuple(frontier)


def _prune_crowding(frontier: tuple[ParetoPoint, ...], max_frontier: int) -> tuple[ParetoPoint, ...]:
    """Keep extreme points and evenly spread tradeoffs using normalized crowding distance."""
    if len(frontier) <= max_frontier:
        return frontier

    m = len(frontier)
    crowding = [0.0] * m
    objectives: tuple[Callable[[ParetoPoint], float], ...] = (
        lambda p: float(p.total_semesters),
        lambda p: p.credit_imbalance,
        lambda p: p.preference_score,
    )
    for fn in objectives:
        order = sorted(range(m), key=lambda i: fn(frontier[i]))
        lo = fn(frontier[order[0]])
        hi = fn(frontier[order[-1]])
        span = hi - lo
        if span == 0.0:
            continue
        crowding[order[0]] = math.inf
        crowding[order[-1]] = math.inf
        for pos in range(1, m - 1):
            idx = order[pos]
            if math.isinf(crowding[idx]):
                continue
            prev_val = fn(frontier[order[pos - 1]])
            next_val = fn(frontier[order[pos + 1]])
            crowding[idx] += (next_val - prev_val) / span

    chosen_idx = sorted(range(m), key=lambda i: (-crowding[i], i))[:max_frontier]
    selected = [frontier[i] for i in chosen_idx]
    selected.sort(key=_objective_key)
    return tuple(selected)


def _run_priority_list(
    sub: _CompiledSubproblem,
    constraints: ScheduleConstraints,
    eff_max_courses: int | None,
    eff_max_credits: int | None,
    priority_key: Callable[[int, list[int]], tuple[float, ...]],
) -> tuple[tuple[str, ...], ...] | None:
    """Parameterized list scheduler obeying full F3 constraints and effective semester caps."""
    rem_mask = sub.full_mask
    if rem_mask == 0:
        return ()
    items = sub.items
    m = len(items)
    max_min_term = max((it.min_term for it in items), default=1)

    semesters: list[tuple[str, ...]] = []
    term = 1
    empty_streak = 0
    while rem_mask:
        cur_p = _term_parity(term, constraints.start_term_parity)
        tail_p = sub.tail_by_parity[cur_p]

        candidates: list[int] = []
        mask = rem_mask
        while mask:
            lsb = mask & -mask
            i = lsb.bit_length() - 1
            mask ^= lsb
            if _coreq_pack_for_item(sub, i, rem_mask, term, cur_p) is not None:
                candidates.append(i)

        candidates.sort(key=lambda i: priority_key(i, tail_p))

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
            if eff_max_courses is not None and used_courses + d_courses > eff_max_courses:
                continue
            if eff_max_credits is not None and used_credits + d_credits > eff_max_credits:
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

    return _strip_trailing_empty(tuple(semesters))


def _local_search_improve(
    curriculum: Curriculum,
    semesters: tuple[tuple[str, ...], ...],
    constraints: ScheduleConstraints,
    passed: AbstractSet[str],
    prefs: Mapping[str, float],
    balance_metric: BalanceMetric,
    mode: str,
    allow_extra_term: bool,
    max_iters: int = 24,
) -> list[tuple[tuple[str, ...], ...]]:
    """Constraint-preserving local search via single-course moves and pairwise swaps.

    Returns snapshots of improved schedules found along the search trajectory.
    """
    cmap = curriculum.course_map()
    position = {c.code: i for i, c in enumerate(curriculum.courses)}
    total = len(semesters) + (1 if allow_extra_term else 0)
    if total < 2 or not semesters:
        return []

    term_of: dict[str, int] = {
        code: t for t, sem in enumerate(semesters, start=1) for code in sem
    }
    count = [0] + [len(sem) for sem in semesters] + ([0] if allow_extra_term else [])
    load = (
        [0]
        + [sum(cmap[code].credits for code in sem) for sem in semesters]
        + ([0] if allow_extra_term else [])
    )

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

    total_credits = sum(load[1:])
    max_pref_abs = max((abs(v) for v in prefs.values()), default=0.0)
    pref_scale = (max_pref_abs * total) if max_pref_abs > 0 else 1.0

    def active_terms() -> int:
        end = total
        while end > 0 and count[end] == 0:
            end -= 1
        return end

    def score() -> tuple[float, ...]:
        h = active_terms()
        loads_h = load[1 : h + 1]
        mean = total_credits / h
        std = math.sqrt(sum((x - mean) ** 2 for x in loads_h) / h)
        rng = float(max(loads_h) - min(loads_h))
        imb = std if balance_metric == "std" else rng
        pref = 0.0
        if prefs:
            for code, t in term_of.items():
                w = prefs.get(code)
                if w is not None:
                    pref += w * (h + 1 - t)
        if mode == "balance":
            return (float(h), imb, rng, -pref)
        if mode == "preference":
            return (float(h), -pref, imb, rng)
        # Blended tradeoff: normalize imbalance and preference
        norm_imb = imb / max(1.0, float(constraints.max_credits or total_credits))
        norm_pref = pref / pref_scale
        return (float(h), norm_imb - 0.65 * norm_pref, imb, -pref)

    def fits(code: str) -> bool:
        t = term_of[code]
        course = cmap[code]
        parity = _term_parity(t, constraints.start_term_parity)
        return (
            (not constraints.use_parity or course.parity in ("any", parity))
            and t >= constraints.min_term_for_course.get(code, 1)
            and all(term_of.get(x, 0) < t for x in course.prereqs)
            and all(term_of.get(x, 0) <= t for x in coreqs[code])
            and all(term_of[x] > t for x in later[code])
            and all(term_of[x] >= t for x in beside_later[code])
        )

    def within_limits(t: int, allow_empty_last: bool) -> bool:
        if count[t] < 0:
            return False
        if count[t] == 0 and not (allow_empty_last and t >= active_terms()):
            return False
        if constraints.max_courses is not None and count[t] > constraints.max_courses:
            return False
        if constraints.max_credits is not None and load[t] > constraints.max_credits:
            return False
        return True

    def place(code: str, t: int) -> None:
        old = term_of[code]
        count[old] -= 1
        load[old] -= cmap[code].credits
        term_of[code] = t
        count[t] += 1
        load[t] += cmap[code].credits

    def snapshot() -> tuple[tuple[str, ...], ...]:
        h = active_terms()
        buckets: list[list[str]] = [[] for _ in range(h)]
        for code in sorted(term_of, key=position.__getitem__):
            buckets[term_of[code] - 1].append(code)
        return tuple(tuple(b) for b in buckets)

    cur_score = score()
    codes_ordered = sorted(term_of, key=position.__getitem__)
    snapshots: list[tuple[tuple[str, ...], ...]] = []

    for _ in range(max_iters):
        improved = False

        # Phase 1: Single-course moves from heavier (or later for preference) terms.
        if mode == "preference":
            move_candidates = sorted(
                (c for c in codes_ordered if prefs.get(c, 0.0) > 0.0),
                key=lambda c: (-prefs[c], -term_of[c], c),
            )
        else:
            move_candidates = sorted(
                codes_ordered,
                key=lambda c: (-load[term_of[c]], -cmap[c].credits, c),
            )

        for code in move_candidates:
            src = term_of[code]
            dests = (
                range(1, src)
                if mode == "preference"
                else sorted(range(1, total + 1), key=lambda t: (load[t], t))
            )
            for dst in dests:
                if dst == src:
                    continue
                if mode == "balance" and load[dst] >= load[src] and not (allow_extra_term and dst == total):
                    continue
                place(code, dst)
                if within_limits(src, allow_empty_last=True) and within_limits(dst, allow_empty_last=True) and fits(code):
                    new_score = score()
                    if new_score < cur_score:
                        cur_score = new_score
                        improved = True
                        break
                place(code, src)
            if improved:
                snapshots.append(snapshot())
                break

        if improved:
            continue

        # Phase 2: Pairwise swaps between distinct semesters.
        h = active_terms()
        if mode == "preference":
            src_terms = sorted(range(2, h + 1), reverse=True)
            dst_terms = sorted(range(1, h))
        else:
            src_terms = sorted(range(1, h + 1), key=lambda t: (-load[t], t))
            dst_terms = sorted(range(1, h + 1), key=lambda t: (load[t], t))

        by_term: dict[int, list[str]] = {t: [] for t in range(1, h + 1)}
        for code in codes_ordered:
            by_term[term_of[code]].append(code)

        for t1 in src_terms:
            for t2 in dst_terms:
                if t1 == t2:
                    continue
                if mode == "balance" and load[t1] <= load[t2]:
                    continue
                if mode == "preference" and t2 >= t1:
                    continue
                for c1 in by_term[t1]:
                    for c2 in by_term[t2]:
                        if mode == "balance" and cmap[c1].credits <= cmap[c2].credits:
                            continue
                        if mode == "preference" and prefs.get(c1, 0.0) <= prefs.get(c2, 0.0):
                            continue
                        place(c1, t2)
                        place(c2, t1)
                        if (
                            within_limits(t1, allow_empty_last=False)
                            and within_limits(t2, allow_empty_last=False)
                            and fits(c1)
                            and fits(c2)
                        ):
                            new_score = score()
                            if new_score < cur_score:
                                cur_score = new_score
                                improved = True
                                break
                        place(c1, t1)
                        place(c2, t2)
                    if improved:
                        break
                if improved:
                    break
            if improved:
                snapshots.append(snapshot())
                break

        if not improved:
            break

    return snapshots


def _collect_elective_selections(
    curriculum: Curriculum,
    passed_set: set[str],
    mandatory: set[str],
    group_specs: list[tuple[str, int, list[str]]],
    constraints: ScheduleConstraints,
    prefs: Mapping[str, float],
    deadline: float,
) -> list[set[str]]:
    """Collect a small diverse set of valid elective selections (including preference-driven)."""
    cmap = curriculum.course_map()
    if not group_specs:
        return [mandatory]

    selections: list[set[str]] = []
    seen: set[frozenset[str]] = set()

    def add_sel(sel: set[str]) -> None:
        key = frozenset(sel)
        if key not in seen:
            seen.add(key)
            selections.append(sel)

    orders: list[Callable[[str], tuple[int, int, str]]] = [
        lambda code: (cmap[code].credits, 0, code),
    ]
    if prefs:
        orders.insert(
            0,
            lambda code: (-int(round(prefs.get(code, 0.0) * 1000)), cmap[code].credits, code),
        )
    orders.append(lambda code: (-cmap[code].credits, 0, code))

    for order in orders:
        if time.perf_counter() >= deadline or len(selections) >= 4:
            break
        try:
            for sel in itertools.islice(
                _iter_elective_selections(
                    curriculum,
                    passed_set,
                    mandatory,
                    group_specs,
                    constraints.use_coreqs,
                    order=order,
                    deadline=deadline,
                    min_terms=constraints.min_term_for_course,
                ),
                2,
            ):
                add_sel(sel)
                if len(selections) >= 4:
                    break
        except _SelectionTimeout:
            break

    return selections


def compute_pareto_frontier(
    curriculum: Curriculum,
    constraints: ScheduleConstraints,
    passed: AbstractSet[str] = frozenset(),
    preferences: Mapping[str, float] | None = None,
    balance_metric: BalanceMetric = "std",
    extra_terms: int = 3,
    max_candidates: int = 120,
    max_frontier: int = 30,
    seed: int = 2026,
    time_limit_s: float = 3.0,
) -> ParetoFrontierResult:
    """Compute an approximate Pareto frontier across (semesters, credit imbalance, preference)."""
    t0 = time.perf_counter()
    deadline = t0 + max(0.1, time_limit_s)
    cmap = curriculum.course_map()
    prefs = _validate_preferences(cmap, preferences)
    passed_set = set(passed) & set(cmap.keys())

    if constraints.max_courses is not None and constraints.max_courses <= 0:
        if any(c.code not in passed_set for c in curriculum.courses):
            return ParetoFrontierResult(
                frontier=(),
                candidates_evaluated=0,
                balance_metric=balance_metric,
                runtime_ms=(time.perf_counter() - t0) * 1000.0,
                warning="Số môn tối đa mỗi kỳ phải >= 1.",
            )
    if constraints.max_credits is not None and constraints.max_credits <= 0:
        if any(c.code not in passed_set for c in curriculum.courses):
            return ParetoFrontierResult(
                frontier=(),
                candidates_evaluated=0,
                balance_metric=balance_metric,
                runtime_ms=(time.perf_counter() - t0) * 1000.0,
                warning="Số tín chỉ tối đa mỗi kỳ phải >= 1.",
            )

    mandatory, group_specs, err = _prepare_elective_options(curriculum, passed_set, constraints)
    if err is not None:
        return ParetoFrontierResult(
            frontier=(),
            candidates_evaluated=0,
            balance_metric=balance_metric,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            warning=err,
        )

    if not mandatory and not group_specs:
        empty_pt = evaluate_schedule(curriculum, (), prefs, balance_metric, strategy="empty")
        return ParetoFrontierResult(
            frontier=(empty_pt,),
            candidates_evaluated=1,
            balance_metric=balance_metric,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
        )

    rng = random.Random(seed)
    candidates: list[ParetoPoint] = []
    seen_schedules: set[tuple[tuple[str, ...], ...]] = set()

    def record(sems: tuple[tuple[str, ...], ...], strategy: str) -> ParetoPoint | None:
        trimmed = _strip_trailing_empty(sems)
        if trimmed in seen_schedules:
            return None
        seen_schedules.add(trimmed)
        pt = evaluate_schedule(curriculum, trimmed, prefs, balance_metric, strategy=strategy)
        candidates.append(pt)
        return pt

    # 1. Seed with list heuristic (fast) and optionally a short B&B run for tight H_min.
    heur = schedule_list_heuristic(curriculum, constraints, passed=passed_set)
    base_h: int | None = None
    if heur.status in ("optimal", "feasible"):
        record(heur.semesters, "list_heuristic")
        base_h = heur.total_semesters

    bnb_budget = min(0.6, max(0.15, time_limit_s * 0.2))
    if time.perf_counter() + bnb_budget < deadline:
        bnb = schedule_branch_and_bound(
            curriculum, constraints, passed=passed_set, time_limit_s=bnb_budget
        )
        if bnb.status in ("optimal", "feasible"):
            record(bnb.semesters, "branch_and_bound")
            base_h = min(base_h, bnb.total_semesters) if base_h is not None else bnb.total_semesters

    # 2. Collect diverse valid elective selections and compile their subproblems.
    selections = _collect_elective_selections(
        curriculum, passed_set, mandatory, group_specs, constraints, prefs, deadline
    )
    compiled: list[_CompiledSubproblem] = []
    for sel in selections:
        if not sel:
            continue
        sub, err_s = _compile_subproblem(curriculum, sel, constraints)
        if err_s is None and sub is not None:
            compiled.append(sub)

    if not compiled and not candidates:
        return ParetoFrontierResult(
            frontier=(),
            candidates_evaluated=0,
            balance_metric=balance_metric,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            warning=heur.stop_reason or _EMPTY_WARNING,
        )

    # 3. Sweep multiple priority strategies and effective load caps for each selection.
    h_anchor = base_h if base_h is not None else 1
    safe_extra = max(0, extra_terms)

    for sel_idx, sub in enumerate(compiled):
        if time.perf_counter() >= deadline or len(candidates) >= max_candidates:
            break
        m = len(sub.items)
        item_prefs = [
            sum(prefs.get(code, 0.0) for code in it.courses)
            for it in sub.items
        ]
        min_item_cap_cr = max((it.credits for it in sub.items), default=1)
        min_item_cap_sz = max((it.size for it in sub.items), default=1)

        def _make_pref_key(ip: list[float]) -> Callable[[int, list[int]], tuple[float, ...]]:
            def _key(i: int, tp: list[int]) -> tuple[float, ...]:
                return (-ip[i], -tp[i], -sub.items[i].credits, i)

            return _key

        def _make_blend_key(ip: list[float]) -> Callable[[int, list[int]], tuple[float, ...]]:
            def _key(i: int, tp: list[int]) -> tuple[float, ...]:
                return (-(tp[i] + 1.5 * ip[i]), -len(sub.strict_succ[i]), i)

            return _key

        def _make_noise_key(
            noise_vec: list[float], ip: list[float]
        ) -> Callable[[int, list[int]], tuple[float, ...]]:
            def _key(i: int, tp: list[int]) -> tuple[float, ...]:
                return (-(tp[i] + noise_vec[i] + 0.5 * ip[i]), i)

            return _key

        strategies: list[tuple[str, Callable[[int, list[int]], tuple[float, ...]]]] = [
            (
                "critical_path",
                lambda i, tp: (
                    -tp[i],
                    -(len(sub.strict_succ[i]) + len(sub.weak_succ[i])),
                    -sub.items[i].credits,
                    i,
                ),
            ),
            (
                "heavy_first",
                lambda i, tp: (-sub.items[i].credits, -tp[i], i),
            ),
            (
                "light_first",
                lambda i, tp: (sub.items[i].credits, -tp[i], i),
            ),
        ]
        if prefs:
            strategies.append(("pref_first", _make_pref_key(item_prefs)))
            strategies.append(("blended_pref", _make_blend_key(item_prefs)))

        # Build effective credit caps anchored to target semester counts [h_anchor, h_anchor + safe_extra].
        credit_caps: list[int | None] = [constraints.max_credits]
        for t in range(h_anchor, h_anchor + safe_extra + 1):
            cap_t = max(min_item_cap_cr, math.ceil(sub.total_credits / max(1, t)))
            if constraints.max_credits is not None:
                cap_t = min(cap_t, constraints.max_credits)
            if cap_t not in credit_caps:
                credit_caps.append(cap_t)

        course_caps: list[int | None] = [constraints.max_courses]
        if constraints.max_courses is not None:
            for t in range(h_anchor, h_anchor + safe_extra + 1):
                sz_t = max(min_item_cap_sz, math.ceil(sub.total_courses / max(1, t)))
                sz_t = min(sz_t, constraints.max_courses)
                if sz_t not in course_caps:
                    course_caps.append(sz_t)

        sel_tag = "" if sel_idx == 0 else f"_alt{sel_idx}"

        for strat_name, key_fn in strategies:
            for cr_cap in credit_caps:
                if time.perf_counter() >= deadline or len(candidates) >= max_candidates:
                    break
                sems = _run_priority_list(sub, constraints, constraints.max_courses, cr_cap, key_fn)
                if sems is not None:
                    record(sems, f"{strat_name}{sel_tag}")

        for sz_cap in course_caps[1:]:
            if time.perf_counter() >= deadline or len(candidates) >= max_candidates:
                break
            sems = _run_priority_list(
                sub, constraints, sz_cap, constraints.max_credits, strategies[0][1]
            )
            if sems is not None:
                record(sems, f"course_cap_{sz_cap}{sel_tag}")

        # A handful of deterministic randomized runs for diversity.
        for r_idx in range(4 if sel_idx == 0 else 2):
            if time.perf_counter() >= deadline or len(candidates) >= max_candidates:
                break
            noise = [rng.random() * 1.5 for _ in range(m)]
            cap_pick = rng.choice(credit_caps)
            sems = _run_priority_list(
                sub,
                constraints,
                constraints.max_courses,
                cap_pick,
                _make_noise_key(noise, item_prefs),
            )
            if sems is not None:
                record(sems, f"randomized_{r_idx}{sel_tag}")

    if not candidates:
        return ParetoFrontierResult(
            frontier=(),
            candidates_evaluated=0,
            balance_metric=balance_metric,
            runtime_ms=(time.perf_counter() - t0) * 1000.0,
            warning=_EMPTY_WARNING,
        )

    # 4. Run constraint-preserving local search on the best seeds per semester count.
    seed_points: dict[int, list[ParetoPoint]] = {}
    for pt in candidates:
        seed_points.setdefault(pt.total_semesters, []).append(pt)

    ls_modes: tuple[str, ...] = ("balance", "preference", "tradeoff") if prefs else ("balance",)
    seeds_to_refine: list[ParetoPoint] = []
    for h in sorted(seed_points):
        group = seed_points[h]
        best_bal = min(group, key=lambda p: (p.credit_imbalance, -p.preference_score))
        seeds_to_refine.append(best_bal)
        if prefs:
            best_pref = max(group, key=lambda p: (p.preference_score, -p.credit_imbalance))
            if best_pref != best_bal:
                seeds_to_refine.append(best_pref)

    for seed_pt in seeds_to_refine:
        if time.perf_counter() >= deadline:
            break
        for mode in ls_modes:
            if time.perf_counter() >= deadline:
                break
            improved_snaps = _local_search_improve(
                curriculum,
                seed_pt.semesters,
                constraints,
                passed_set,
                prefs,
                balance_metric,
                mode=mode,
                allow_extra_term=False,
            )
            for snap in improved_snaps:
                record(snap, f"local_{mode}")

    # Also stretch the shortest seed into +1..extra_terms and rebalance credits.
    min_h_seed = min(seed_points)
    stretch_base = min(seed_points[min_h_seed], key=lambda p: (p.credit_imbalance, -p.preference_score))
    cur_stretch = stretch_base.semesters
    for step in range(1, safe_extra + 1):
        if time.perf_counter() >= deadline:
            break
        snaps = _local_search_improve(
            curriculum,
            cur_stretch,
            constraints,
            passed_set,
            prefs,
            balance_metric,
            mode="balance",
            allow_extra_term=True,
        )
        if not snaps:
            break
        for snap in snaps:
            record(snap, f"stretch_balance_{step}")
        cur_stretch = snaps[-1]

    # 5. Non-dominated sorting + crowding pruning.
    frontier = non_dominated_filter(candidates)
    if max_frontier > 0 and len(frontier) > max_frontier:
        frontier = _prune_crowding(frontier, max_frontier)

    return ParetoFrontierResult(
        frontier=frontier,
        candidates_evaluated=len(candidates),
        balance_metric=balance_metric,
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
    )
