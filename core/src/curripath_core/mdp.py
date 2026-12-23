"""Planning when courses can be failed: a Markov decision process and a Monte Carlo simulation.

Model. The set C' of courses to pass is fixed. Course c is failed with probability p_c in [0, 1),
independently of every other course and attempt, and is retaken until passed. The state is the set S
of courses passed so far, plus the parity of the coming semester when some course is only offered in
odd or even ones. An action A is a set of open courses within the semester limits. Every semester
costs 1, so the value V(S) is the least expected number of semesters still needed.

Bellman equation without parity, with q = prod_{c in A} p_c the chance that all of A is failed:

    V(S) = 1 + sum_{P != {}} Pr(P | A) V(S | P) + q V(S)
         = min_A (1 + sum_{P != {}} Pr(P | A) V(S | P)) / (1 - q).

The sum only uses larger sets, so V is computed exactly, without value iteration.

Only actions that cannot be extended are tried. V never grows when S grows (from S' containing S,
follow the plan for S and skip what is already passed), and with the same exam outcomes a larger
action passes a superset of courses, so extending an action never hurts.
"""

from __future__ import annotations

import math
import random
import time
from collections import Counter
from dataclasses import dataclass
from typing import AbstractSet, Collection, Iterator, Mapping, Sequence

from .models import (
    Curriculum,
    MdpExactResult,
    MonteCarloResult,
    ScheduleConstraints,
    TermParity,
)
from .scheduling import (
    _compile_subproblem,
    _term_parity,
    schedule_branch_and_bound,
    schedule_list_heuristic,
)

MAX_EXACT_COURSES = 12
_MAX_TERMS = 10_000
_Z95 = 1.959963984540054
_OTHER: dict[TermParity, TermParity] = {"odd": "even", "even": "odd"}


@dataclass(frozen=True)
class _Problem:
    """C' as bitmasks: bit i stands for codes[i]."""

    codes: tuple[str, ...]
    fail: tuple[float, ...]
    credits: tuple[int, ...]
    prereqs: tuple[int, ...]
    coreqs: tuple[int, ...]
    offered: dict[TermParity, int]
    priority: dict[TermParity, tuple[int, ...]]
    max_courses: int | None
    max_credits: int | None
    start: TermParity

    @property
    def full(self) -> int:
        return (1 << len(self.codes)) - 1

    @property
    def uses_parity(self) -> bool:
        return self.offered["odd"] != self.offered["even"]

    def names(self, mask: int) -> tuple[str, ...]:
        return tuple(self.codes[i] for i in _bits(mask))

    def fits(self, mask: int) -> bool:
        if self.max_courses is not None and mask.bit_count() > self.max_courses:
            return False
        return self.max_credits is None or sum(self.credits[i] for i in _bits(mask)) <= self.max_credits

    def open_courses(self, done: int, parity: TermParity) -> int:
        """Unpassed courses offered now whose prerequisites are all passed (corequisites not checked)."""
        return sum(1 << i for i in _bits(self.offered[parity] & ~done) if not self.prereqs[i] & ~done)


def _bits(mask: int) -> Iterator[int]:
    while mask:
        low = mask & -mask
        yield low.bit_length() - 1
        mask ^= low


def _check_probability(value: float, label: str) -> float:
    if not 0.0 <= value < 1.0:
        raise ValueError(f"Xác suất trượt của {label} phải nằm trong [0, 1), nhận được {value}.")
    return float(value)


def _build_problem(
    curriculum: Curriculum,
    constraints: ScheduleConstraints,
    fail_probs: Mapping[str, float],
    default_fail_prob: float,
    passed: AbstractSet[str],
    courses: Collection[str],
) -> _Problem:
    cmap = curriculum.course_map()
    _check_probability(default_fail_prob, "các môn còn lại")
    for code, value in fail_probs.items():
        if code not in cmap:
            raise ValueError(f"Học phần '{code}' không thuộc chương trình đào tạo.")
        _check_probability(value, code)
    if constraints.min_term_for_course:
        raise ValueError("Mô hình bất định không hỗ trợ ràng buộc học kỳ sớm nhất của từng môn.")
    if any(limit is not None and limit < 1 for limit in (constraints.max_courses, constraints.max_credits)):
        raise ValueError("Số môn và số tín chỉ tối đa mỗi kỳ phải >= 1.")

    chosen = set(courses) - passed
    for code in chosen:
        if code not in cmap:
            raise ValueError(f"Học phần '{code}' không thuộc chương trình đào tạo.")
        needed = cmap[code].prereqs + (cmap[code].coreqs if constraints.use_coreqs else ())
        missing = [c for c in needed if c not in chosen and c not in passed]
        if missing:
            raise ValueError(f"Tập môn thiếu điều kiện của {code}: {', '.join(missing)}.")

    # Rejects cycles and courses that can never fit in a semester, and gives the list priorities.
    sub, err = _compile_subproblem(curriculum, chosen, constraints)
    if sub is None:
        raise ValueError(err or "Không khả thi.")

    codes = tuple(c.code for c in curriculum.courses if c.code in chosen)
    bit = {code: 1 << i for i, code in enumerate(codes)}
    item_of = {code: i for i, item in enumerate(sub.items) for code in item.courses}

    def order(parity: TermParity) -> tuple[int, ...]:
        def key(i: int) -> tuple[int, int, int, int]:
            j = item_of[codes[i]]
            degree = len(sub.strict_succ[j]) + len(sub.weak_succ[j])
            return -sub.tail_by_parity[parity][j], -degree, -sub.items[j].credits, j

        return tuple(sorted(range(len(codes)), key=key))

    def offered(parity: TermParity) -> int:
        return sum(
            bit[c] for c in codes if not constraints.use_parity or cmap[c].parity in ("any", parity)
        )

    return _Problem(
        codes=codes,
        fail=tuple(float(fail_probs.get(c, default_fail_prob)) for c in codes),
        credits=tuple(cmap[c].credits for c in codes),
        prereqs=tuple(sum(bit[p] for p in set(cmap[c].prereqs) if p in bit) for c in codes),
        coreqs=tuple(
            sum(bit[p] for p in set(cmap[c].coreqs) if p in bit) if constraints.use_coreqs else 0 for c in codes
        ),
        offered={"odd": offered("odd"), "even": offered("even")},
        priority={"odd": order("odd"), "even": order("even")},
        max_courses=constraints.max_courses,
        max_credits=constraints.max_credits,
        start=constraints.start_term_parity,
    )


def _actions(problem: _Problem, done: int, parity: TermParity) -> list[int]:
    """Feasible actions to which no single course can be added."""
    ready = problem.open_courses(done, parity)
    feasible: set[int] = set()
    mask = ready
    while mask:
        if problem.fits(mask) and not any(problem.coreqs[i] & ~(done | mask) for i in _bits(mask)):
            feasible.add(mask)
        mask = (mask - 1) & ready
    return sorted(a for a in feasible if not any(a | 1 << i in feasible for i in _bits(ready & ~a)))


def _solve_state(options: dict[TermParity, list[tuple[float, float, int]]]) -> dict[TermParity, tuple[float, int]]:
    """Solve V(S, odd) and V(S, even), which refer to each other when a whole semester is failed.

    An option (a, q, A) means V(S, t) = a + q V(S, other t). Policy iteration: evaluate the current
    pair of options exactly, then switch to better ones; every switch strictly improves, so it stops.
    """
    odd, even = options["odd"][0], options["even"][0]
    while True:
        v_odd = (odd[0] + odd[1] * even[0]) / (1.0 - odd[1] * even[1])
        v_even = even[0] + even[1] * v_odd
        best_odd = min(options["odd"], key=lambda o: o[0] + o[1] * v_even)
        best_even = min(options["even"], key=lambda o: o[0] + o[1] * v_odd)
        better_odd = best_odd[0] + best_odd[1] * v_even < v_odd - 1e-12
        better_even = best_even[0] + best_even[1] * v_odd < v_even - 1e-12
        if not better_odd and not better_even:
            return {"odd": (v_odd, odd[2]), "even": (v_even, even[2])}
        odd = best_odd if better_odd else odd
        even = best_even if better_even else even


def _transitions(problem: _Problem, done: int, action: int) -> tuple[list[tuple[float, int]], float]:
    """Split outcomes of `action` into strict supersets (P != empty) and Pr(all failed)."""
    outcomes: list[tuple[float, int]] = [(1.0, done)]
    for i in _bits(action):
        p = problem.fail[i]
        passing = [(pr * (1.0 - p), s | (1 << i)) for pr, s in outcomes]
        outcomes = passing + ([(pr * p, s) for pr, s in outcomes] if p > 0.0 else [])
    stay = 0.0
    moved: list[tuple[float, int]] = []
    for pr, s in outcomes:
        if s == done:
            stay += pr
        else:
            moved.append((pr, s))
    return moved, stay


def _collect_reachable(
    problem: _Problem,
) -> dict[int, dict[TermParity, list[tuple[int, list[tuple[float, int]], float]]]]:
    """Iteratively discover reachable states S from empty set and cache action transitions."""
    parities: tuple[TermParity, ...] = ("odd", "even") if problem.uses_parity else ("odd",)
    transitions: dict[int, dict[TermParity, list[tuple[int, list[tuple[float, int]], float]]]] = {}
    stack = [0]
    seen = {0, problem.full}
    while stack:
        done = stack.pop()
        if done == problem.full:
            continue
        by_parity: dict[TermParity, list[tuple[int, list[tuple[float, int]], float]]] = {}
        for now in parities:
            entries: list[tuple[int, list[tuple[float, int]], float]] = []
            for action in _actions(problem, done, now):
                moved, stay = _transitions(problem, done, action)
                entries.append((action, moved, stay))
                for _, nxt in moved:
                    if nxt not in seen:
                        seen.add(nxt)
                        stack.append(nxt)
            by_parity[now] = entries
        transitions[done] = by_parity
    return transitions


def distribution_quantile(distribution: Sequence[tuple[int, float]], q: float) -> int:
    """Smallest semester count H with cumulative probability >= q (0 < q <= 1)."""
    if not distribution:
        raise ValueError("Phân bố xác suất rỗng.")
    if not 0.0 < q <= 1.0:
        raise ValueError(f"Phân vị q phải nằm trong (0, 1], nhận được {q}.")
    cumulative = 0.0
    ordered = sorted(distribution)
    for semesters, prob in ordered:
        cumulative += prob
        if cumulative >= q - 1e-12:
            return semesters
    return ordered[-1][0]


def on_time_probability(distribution: Sequence[tuple[int, float]], target_semesters: int) -> float:
    """Probability of graduating in at most `target_semesters` semesters."""
    return sum(prob for semesters, prob in distribution if semesters <= target_semesters)


def solve_mdp_exact(
    curriculum: Curriculum,
    constraints: ScheduleConstraints,
    fail_probs: Mapping[str, float] | None = None,
    default_fail_prob: float = 0.0,
    passed: AbstractSet[str] = frozenset(),
    courses: Collection[str] | None = None,
) -> MdpExactResult:
    """Least expected number of semesters E[H*] and an optimal policy, for at most 12 courses.

    Solves the Bellman equations strictly backward by subset size |S| = |C'| - 1 down to 0.
    `courses` is C'. By default it is the set chosen by branch and bound, so electives are those of a
    shortest schedule without failures; a failed elective is retaken, not replaced.
    """
    t0 = time.perf_counter()
    if courses is None:
        plan = schedule_branch_and_bound(curriculum, constraints, passed=passed)
        if plan.status not in ("optimal", "feasible"):
            raise ValueError(plan.stop_reason or "Không khả thi.")
        courses = {c for sem in plan.semesters for c in sem}
    problem = _build_problem(curriculum, constraints, fail_probs or {}, default_fail_prob, passed, courses)
    if len(problem.codes) > MAX_EXACT_COURSES:
        raise ValueError(
            f"Giải chính xác chỉ hỗ trợ tối đa {MAX_EXACT_COURSES} môn (đang có {len(problem.codes)}). "
            "Hãy dùng mô phỏng Monte Carlo."
        )

    transitions = _collect_reachable(problem)
    solved: dict[int, dict[TermParity, tuple[float, int]]] = {
        problem.full: {"odd": (0.0, 0), "even": (0.0, 0)}
    }

    # Backward Bellman DP ordered strictly by descending subset cardinality |S|.
    for done in sorted(transitions, key=int.bit_count, reverse=True):
        by_parity = transitions[done]
        if problem.uses_parity:
            # Nothing on offer: wait one semester, i.e. cost 1 and the same S with certainty.
            options_by_parity: dict[TermParity, list[tuple[float, float, int]]] = {
                now: [
                    (1.0 + sum(pr * solved[s][following][0] for pr, s in moved), stay, action)
                    for action, moved, stay in by_parity[now]
                ]
                or [(1.0, 1.0, 0)]
                for now, following in _OTHER.items()
            }
            solved[done] = _solve_state(options_by_parity)
        else:
            choices = [
                (1.0 + sum(pr * solved[s]["odd"][0] for pr, s in moved), stay, action)
                for action, moved, stay in by_parity["odd"]
            ]
            cost, q, action = min(choices, key=lambda o: o[0] / (1.0 - o[1]))
            solved[done] = {now: (cost / (1.0 - q), action) for now in _OTHER}

    expected = solved[0][problem.start][0]
    policy = {
        (frozenset(problem.names(done)), now): problem.names(action)
        for done, by_parity in solved.items()
        if done != problem.full
        for now, (_, action) in by_parity.items()
    }
    return MdpExactResult(
        expected_semesters=expected,
        courses=problem.codes,
        policy=policy,
        first_action=policy.get((frozenset(), problem.start), ()),
        states_explored=len(solved),
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
    )


def _list_action(problem: _Problem, done: int, parity: TermParity) -> int:
    """The semester that longest-remaining-path list scheduling takes from this state."""
    ready = problem.open_courses(done, parity)
    chosen = 0
    for i in problem.priority[parity]:
        if not ready >> i & 1 or chosen >> i & 1:
            continue
        pack, frontier = 0, 1 << i
        while frontier:  # corequisites not passed yet must be taken in the same semester
            pack |= frontier
            frontier = 0
            for j in _bits(pack):
                frontier |= problem.coreqs[j] & ~done & ~pack
        if not pack & ~ready and problem.fits(chosen | pack):
            chosen |= pack
    return chosen


def simulate_mdp_monte_carlo(
    curriculum: Curriculum,
    constraints: ScheduleConstraints,
    fail_probs: Mapping[str, float] | None = None,
    default_fail_prob: float = 0.0,
    passed: AbstractSet[str] = frozenset(),
    courses: Collection[str] | None = None,
    runs: int = 1000,
    seed: int = 2026,
    policy: Mapping[tuple[frozenset[str], TermParity], tuple[str, ...]] | None = None,
) -> MonteCarloResult:
    """Simulate `runs` students and return the mean number of semesters, its 95% CI and the distribution.

    After every semester the rest is planned again: by `policy` (from `solve_mdp_exact`) if given,
    otherwise by the longest-remaining-path heuristic. The heuristic is a feasible policy, so its true
    mean is an upper bound on E[H*]. The same arguments and seed always give the same result.
    `courses` defaults to the set chosen by the list heuristic.
    """
    t0 = time.perf_counter()
    if runs < 2:
        raise ValueError("Cần ít nhất 2 kịch bản để ước lượng khoảng tin cậy.")
    if courses is None:
        plan = schedule_list_heuristic(curriculum, constraints, passed=passed)
        if plan.status not in ("optimal", "feasible"):
            raise ValueError(plan.stop_reason or "Không khả thi.")
        courses = {c for sem in plan.semesters for c in sem}
    problem = _build_problem(curriculum, constraints, fail_probs or {}, default_fail_prob, passed, courses)
    bit = {code: 1 << i for i, code in enumerate(problem.codes)}
    actions: dict[tuple[int, TermParity], int] = {}

    def act(done: int, parity: TermParity) -> int:
        key = (done, parity)
        if key not in actions:
            if policy is None:
                actions[key] = _list_action(problem, done, parity)
            else:
                taken = policy.get((frozenset(problem.names(done)), parity))
                if taken is None:
                    raise ValueError("Chính sách không khớp với tập môn đang mô phỏng.")
                actions[key] = sum(bit[c] for c in taken)
        return actions[key]

    def run(rng: random.Random | None) -> int:
        done, term = 0, 0
        while done != problem.full:
            term += 1
            if term > _MAX_TERMS:
                raise ValueError("Mô phỏng quá dài: xác suất trượt quá gần 1.")
            for i in _bits(act(done, _term_parity(term, problem.start))):
                if rng is None or rng.random() >= problem.fail[i]:
                    done |= 1 << i
        return term

    rng = random.Random(seed)
    counts = Counter(run(rng) for _ in range(runs))
    mean = sum(h * n for h, n in counts.items()) / runs
    std = math.sqrt(sum(n * (h - mean) ** 2 for h, n in counts.items()) / (runs - 1))
    half = _Z95 * std / math.sqrt(runs)
    distribution = tuple((h, counts[h] / runs) for h in sorted(counts))
    no_failure = run(None)
    return MonteCarloResult(
        expected_semesters=mean,
        ci_low=mean - half,
        ci_high=mean + half,
        std_dev=std,
        distribution=distribution,
        no_failure_semesters=no_failure,
        courses=problem.codes,
        runs=runs,
        seed=seed,
        policy="mdp_exact" if policy is not None else "list_heuristic",
        runtime_ms=(time.perf_counter() - t0) * 1000.0,
        p50_semesters=distribution_quantile(distribution, 0.5),
        p90_semesters=distribution_quantile(distribution, 0.9),
        on_time_probability=on_time_probability(distribution, no_failure),
    )
