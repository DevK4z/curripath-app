"""Two goals at once: few semesters, and an even number of credits per semester.

The set C' of courses is the one of the shortest schedule, so every candidate carries the same W
credits. For H semesters with loads w_1..w_H the standard deviation is

    sigma^2 = (sum w_t^2) / H - (W / H)^2,

and for a fixed H minimizing sigma is minimizing the integer S = sum w_t^2.

Lower bound. S is smallest when the loads differ by at most 1: with W = qH + r, 0 <= r < H,
S >= r (q + 1)^2 + (H - r) q^2. A schedule that reaches it is proven to be the most even one of its
length; otherwise the result is a local optimum and is reported as such.

Local search. A course moves to another semester, or two courses swap, only when the schedule stays
valid and the key (S, max - min, distance to the school's plan) decreases lexicographically. There are
finitely many schedules, so every descent ends. Random moves then restart it, with a fixed seed.
"""

from __future__ import annotations

import math
import random
import time
from fractions import Fraction
from typing import AbstractSet, Sequence

from .models import (
    Curriculum,
    ParetoPoint,
    ParetoResult,
    ScheduleConstraints,
    ScheduleResult,
    SolveStatus,
)
from .scheduling import (
    _compile_subproblem,
    _CompiledSubproblem,
    _compute_gap,
    _term_parity,
    schedule_branch_and_bound,
)

_RESTARTS = 40
_SEED = 20261212
_Key = tuple[int, int, int]


def _least_square_sum(total_credits: int, semesters: int) -> int:
    q, r = divmod(total_credits, semesters)
    return r * (q + 1) ** 2 + (semesters - r) * q**2


def _variance(square_sum: int, total_credits: int, semesters: int) -> Fraction:
    return Fraction(semesters * square_sum - total_credits**2, semesters**2)


def _point_variance(point: ParetoPoint) -> Fraction:
    loads = point.term_credits
    return _variance(sum(w * w for w in loads), sum(loads), len(loads)) if loads else Fraction(0)


def non_dominated(points: Sequence[ParetoPoint]) -> tuple[ParetoPoint, ...]:
    """Points that no other point beats: at most as many semesters and as much spread, one of them less.

    Sorted by (semesters, variance), a point is kept exactly when its variance is below all earlier ones.
    Of several points with the same two values, the one with the smallest max - min is kept.
    """
    front: list[ParetoPoint] = []
    best: Fraction | None = None
    for point in sorted(
        points, key=lambda p: (p.schedule.total_semesters, _point_variance(p), p.credit_range)
    ):
        variance = _point_variance(point)
        if best is None or variance < best:
            front.append(point)
            best = variance
    return tuple(front)


class _Balancer:
    """A valid schedule of the units (single courses or mutual corequisites), improved in place."""

    def __init__(
        self,
        sub: _CompiledSubproblem,
        constraints: ScheduleConstraints,
        term_of: Sequence[int],
        semesters: int,
        plan: Sequence[int | None],
    ) -> None:
        m = len(sub.items)
        self.items = sub.items
        self.constraints = constraints
        self.semesters = semesters
        self.strict_succ = sub.strict_succ
        self.weak_succ = sub.weak_succ
        self.strict_pred: list[list[int]] = [[] for _ in range(m)]
        self.weak_pred: list[list[int]] = [[] for _ in range(m)]
        for u in range(m):
            for v in sub.strict_succ[u]:
                self.strict_pred[v].append(u)
            for v in sub.weak_succ[u]:
                self.weak_pred[v].append(u)
        self.plan = plan
        self.term = list(term_of)
        self.count = [0] * (semesters + 1)
        self.load = [0] * (semesters + 1)
        for i, t in enumerate(self.term):
            self.count[t] += self.items[i].size
            self.load[t] += self.items[i].credits

    def key(self) -> _Key:
        loads = self.load[1:]
        away = sum(
            abs(t - goal) * item.credits
            for t, goal, item in zip(self.term, self.plan, self.items)
            if goal is not None
        )
        return sum(w * w for w in loads), max(loads) - min(loads), away

    def _place(self, i: int, term: int) -> None:
        old, item = self.term[i], self.items[i]
        self.count[old] -= item.size
        self.load[old] -= item.credits
        self.term[i] = term
        self.count[term] += item.size
        self.load[term] += item.credits

    def _fits(self, i: int) -> bool:
        term, item, at = self.term[i], self.items[i], self.term
        c = self.constraints
        return (
            item.parity in ("any", _term_parity(term, c.start_term_parity))
            and term >= item.min_term
            and (c.max_courses is None or self.count[term] <= c.max_courses)
            and (c.max_credits is None or self.load[term] <= c.max_credits)
            and all(at[u] < term for u in self.strict_pred[i])
            and all(at[u] <= term for u in self.weak_pred[i])
            and all(at[v] > term for v in self.strict_succ[i])
            and all(at[v] >= term for v in self.weak_succ[i])
        )

    def _try(self, i: int, term: int, j: int | None, below: _Key | None) -> bool:
        """Move i to `term` (and j the other way); undo unless valid and, if asked, better than `below`."""
        here = self.term[i]
        delta = self.items[i].credits - (self.items[j].credits if j is not None else 0)
        # Change of S when `delta` credits go from `here` to `term`.
        if below is not None and 2 * delta * (self.load[term] - self.load[here] + delta) > 0:
            return False
        self._place(i, term)
        if j is not None:
            self._place(j, here)
        if self._fits(i) and (j is None or self._fits(j)) and (below is None or self.key() < below):
            return True
        self._place(i, here)
        if j is not None:
            self._place(j, term)
        return False

    def descend(self, deadline: float) -> None:
        m = len(self.items)
        improved = True
        while improved:
            improved = False
            for i in range(m):
                if time.perf_counter() >= deadline:
                    return
                for term in range(1, self.semesters + 1):
                    if term != self.term[i] and self._try(i, term, None, self.key()):
                        improved = True
                for j in range(i + 1, m):
                    if self.term[i] != self.term[j] and self._try(i, self.term[j], j, self.key()):
                        improved = True

    def shake(self, rng: random.Random, moves: int) -> None:
        m = len(self.items)
        done = 0
        for _ in range(12 * moves):
            i, j = rng.randrange(m), rng.randrange(m)
            if rng.random() < 0.5:
                term = rng.randint(1, self.semesters)
                done += term != self.term[i] and self._try(i, term, None, None)
            elif self.term[i] != self.term[j]:
                done += self._try(i, self.term[j], j, None)
            if done >= moves:
                return

    def search(self, rng: random.Random, deadline: float) -> None:
        """Descents from random changes of the best schedule so far (iterated local search)."""
        self.descend(deadline)
        target = _least_square_sum(sum(self.load), self.semesters)
        best_key, best_term = self.key(), list(self.term)
        for _ in range(_RESTARTS):
            if best_key[0] == target or time.perf_counter() >= deadline:
                break
            self.shake(rng, rng.randint(2, 6))
            self.descend(deadline)
            if self.key() <= best_key:
                best_key, best_term = self.key(), list(self.term)
            else:
                self.restore(best_term)
        self.restore(best_term)

    def restore(self, terms: Sequence[int]) -> None:
        for i, t in enumerate(terms):
            if self.term[i] != t:
                self._place(i, t)


def _make_point(curriculum: Curriculum, schedule: ScheduleResult) -> ParetoPoint:
    cmap = curriculum.course_map()
    loads = tuple(sum(cmap[code].credits for code in sem) for sem in schedule.semesters)
    total, count = sum(loads), len(loads)
    square_sum, least = sum(w * w for w in loads), _least_square_sum(total, count)
    return ParetoPoint(
        schedule=schedule,
        term_credits=loads,
        std_dev=math.sqrt(_variance(square_sum, total, count)),
        credit_range=max(loads) - min(loads),
        std_lower_bound=math.sqrt(_variance(least, total, count)),
        balance_proven=square_sum == least,
    )


def pareto_semesters_balance(
    curriculum: Curriculum,
    constraints: ScheduleConstraints,
    passed: AbstractSet[str] = frozenset(),
    extra_semesters: int = 2,
    time_limit_s: float = 5.0,
) -> ParetoResult:
    """Trade-off between H and the spread of credits, for H = H_min .. H_min + extra_semesters.

    H_min comes from branch and bound. `points` holds that schedule as it is and the most even schedule
    found for each H; `front` is the non-dominated part. `time_limit_s` limits branch and bound, and then
    the local search. Every schedule keeps all constraints, and `schedule.lb` is still the bound on H.
    """
    t0 = time.perf_counter()
    if extra_semesters < 0:
        raise ValueError("Số kỳ mở rộng phải >= 0.")
    base = schedule_branch_and_bound(curriculum, constraints, passed, time_limit_s)

    def result(status: SolveStatus, points: Sequence[ParetoPoint], reason: str) -> ParetoResult:
        elapsed = (time.perf_counter() - t0) * 1000.0
        return ParetoResult(status, tuple(points), non_dominated(points), reason, elapsed)

    if not base.semesters:
        return result(base.status, (), base.stop_reason)

    chosen = {code for sem in base.semesters for code in sem}
    sub, error = _compile_subproblem(curriculum, chosen, constraints)
    if sub is None:  # the base schedule satisfies every constraint, so its courses always compile
        raise ValueError(error or "Không khả thi.")
    base_term = {code: t for t, sem in enumerate(base.semesters, start=1) for code in sem}
    cmap = curriculum.course_map()
    position = {c.code: i for i, c in enumerate(curriculum.courses)}
    recommended = [
        max((r for code in item.courses if (r := cmap[code].recommended_term) is not None), default=None)
        for item in sub.items
    ]
    plan_length = max((c.recommended_term or 0 for c in curriculum.courses), default=0)

    points = [_make_point(curriculum, base)]
    terms = [base_term[item.courses[0]] for item in sub.items]
    rng = random.Random(_SEED)
    deadline = time.perf_counter() + time_limit_s
    for semesters in range(len(base.semesters), len(base.semesters) + extra_semesters + 1):
        shift = semesters - plan_length
        goals = [None if r is None else max(1, r + shift) for r in recommended]
        balancer = _Balancer(sub, constraints, terms, semesters, goals)
        balancer.search(rng, deadline)
        terms = balancer.term
        if balancer.count[semesters] == 0:
            continue  # nothing moved to the added semester: this is still a shorter schedule
        listed: list[list[str]] = [[] for _ in range(semesters)]
        for item, t in zip(sub.items, terms):
            listed[t - 1].extend(item.courses)
        proven = base.status == "optimal" and semesters == base.total_semesters
        point = _make_point(
            curriculum,
            ScheduleResult(
                status="optimal" if proven else "feasible",
                semesters=tuple(tuple(sorted(sem, key=position.__getitem__)) for sem in listed),
                total_semesters=semesters,
                lb=base.lb,
                ub=semesters,
                gap=_compute_gap(base.lb, semesters),
                runtime_ms=(time.perf_counter() - t0) * 1000.0,
                algorithm="pareto_balance",
                stop_reason="pareto_local_search",
                nodes_explored=base.nodes_explored,
                warning=base.warning,
            ),
        )
        if point.schedule.semesters != base.semesters:
            points.append(point)
    return result(base.status, points, base.stop_reason)
