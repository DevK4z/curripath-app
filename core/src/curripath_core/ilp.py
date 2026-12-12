"""0-1 integer programming for weighted set cover (T6), with no external solver.

    min  sum_c w_c x_c   with   sum_{c covers e} x_c >= 1  for every e,   x_c in {0, 1}

Branch and bound on the LP relaxation. The relaxation is solved through its dual by the simplex
method in exact fractions, so no rounding tolerance is involved. Proofs: docs/chung-minh.md, section 8.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from fractions import Fraction
from math import ceil
from typing import Sequence


@dataclass(frozen=True)
class CoverLp:
    """Optimum of the LP relaxation: primal x (one per column) and dual y (one per row)."""

    value: Fraction
    x: tuple[Fraction, ...]
    y: tuple[Fraction, ...]


@dataclass(frozen=True)
class CoverIlpResult:
    """Best cover found. `lower_bound` is proved; it equals `cost` unless time ran out."""

    selected: tuple[int, ...]
    cost: int
    lower_bound: int
    lp_value: Fraction
    nodes: int
    timed_out: bool


def solve_cover_lp(weights: Sequence[int], rows: Sequence[Sequence[int]]) -> CoverLp:
    """Solve min w.x, sum_{c in rows[e]} x_c >= 1, x >= 0. Every row must list at least one column.

    The simplex runs on the dual (max sum y_e, sum_{e covered by c} y_e <= w_c, y >= 0), where y = 0 is
    feasible because w > 0. Bland's rule prevents cycling.
    """
    m, n = len(weights), len(rows)
    zero, one = Fraction(0), Fraction(1)
    # One constraint per column c: [y_1..y_n | slack_1..slack_m | w_c]. The last line is the objective.
    table = [[zero] * (n + m + 1) for _ in range(m + 1)]
    for c, w in enumerate(weights):
        table[c][n + c] = one
        table[c][-1] = Fraction(w)
    for e, cols in enumerate(rows):
        if not cols:
            raise ValueError("Có kỹ năng không học phần nào phủ được.")
        for c in cols:
            table[c][e] = one
        table[m][e] = -one
    basis = [n + c for c in range(m)]

    while True:
        enter = next((j for j in range(n + m) if table[m][j] < 0), None)
        if enter is None:
            break
        leave = -1
        best: tuple[Fraction, int] | None = None
        for i in range(m):
            if table[i][enter] > 0:
                key = (table[i][-1] / table[i][enter], basis[i])
                if best is None or key < best:
                    best, leave = key, i
        # The dual is bounded (y_e <= w_c for any c covering e), so a leaving row always exists.
        pivot_row = table[leave]
        pivot = pivot_row[enter]
        if pivot != 1:
            pivot_row[:] = [v / pivot for v in pivot_row]
        for i, row in enumerate(table):
            factor = row[enter]
            if i != leave and factor:
                row[:] = [a - factor * b if b else a for a, b in zip(row, pivot_row)]
        basis[leave] = enter

    y = [zero] * n
    for i, var in enumerate(basis):
        if var < n:
            y[var] = table[i][-1]
    return CoverLp(value=table[m][-1], x=tuple(table[m][n : n + m]), y=tuple(y))


def solve_cover_ilp(
    weights: Sequence[int],
    rows: Sequence[Sequence[int]],
    incumbent: Sequence[int],
    deadline: float | None = None,
) -> CoverIlpResult:
    """Minimum-weight cover. `incumbent` is any cover (for example the greedy one) to start from."""
    best = tuple(incumbent)
    best_cost = sum(weights[c] for c in best)
    root_value = Fraction(0)
    nodes = 0
    timed_out = False
    open_bound: int | None = None

    # A node: rows still to cover, columns still allowed, columns fixed to 1, their weight, parent bound.
    all_rows = tuple(range(len(rows)))
    stack: list[tuple[tuple[int, ...], frozenset[int], tuple[int, ...], int, int]] = [
        (all_rows, frozenset(range(len(weights))), (), 0, 0)
    ]
    while stack:
        uncovered, allowed, chosen, spent, parent_bound = stack.pop()
        if parent_bound >= best_cost:
            continue
        if deadline is not None and nodes > 0 and time.perf_counter() >= deadline:
            timed_out = True
            bounds = [parent_bound, *(node[4] for node in stack)]
            open_bound = min(bounds)
            break
        nodes += 1
        if not uncovered:
            best, best_cost = chosen, spent
            continue
        cols = sorted({c for e in uncovered for c in rows[e] if c in allowed})
        position = {c: i for i, c in enumerate(cols)}
        sub_rows = [[position[c] for c in rows[e] if c in position] for e in uncovered]
        if not all(sub_rows):
            continue
        lp = solve_cover_lp([weights[c] for c in cols], sub_rows)
        if nodes == 1:
            root_value = lp.value
        bound = spent + ceil(lp.value)
        if bound >= best_cost:
            continue
        fractional = [i for i, v in enumerate(lp.x) if v.denominator != 1]
        if not fractional:
            best = chosen + tuple(cols[i] for i, v in enumerate(lp.x) if v > 0)
            best_cost = sum(weights[c] for c in best)
            continue
        # Branch on the variable closest to 1/2; explore x = 1 first (pushed last).
        pick = cols[min(fractional, key=lambda i: (abs(lp.x[i] - Fraction(1, 2)), i))]
        stack.append((uncovered, allowed - {pick}, chosen, spent, bound))
        stack.append(
            (
                tuple(e for e in uncovered if pick not in rows[e]),
                allowed - {pick},
                chosen + (pick,),
                spent + weights[pick],
                bound,
            )
        )

    lower = best_cost if open_bound is None else min(best_cost, open_bound)
    return CoverIlpResult(
        selected=best,
        cost=best_cost,
        lower_bound=lower,
        lp_value=root_value,
        nodes=nodes,
        timed_out=timed_out,
    )
