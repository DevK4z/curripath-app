from __future__ import annotations

from dataclasses import dataclass
from typing import AbstractSet, Literal, Sequence

from .models import (
    Curriculum,
    ImpactResult,
    ScheduleConstraints,
    ScheduleResult,
    TermParity,
)
from .scheduling import schedule_branch_and_bound, schedule_list_heuristic


def _term_parity(term: int, start_parity: TermParity) -> TermParity:
    if term % 2 == 1:
        return start_parity
    return "even" if start_parity == "odd" else "odd"


def analyze_failure_impact(
    curriculum: Curriculum,
    baseline: ScheduleResult,
    failed_courses: Sequence[str],
    constraints: ScheduleConstraints,
    passed: AbstractSet[str] = frozenset(),
    allow_elective_substitution: bool = False,
    algorithm: Literal["branch_and_bound", "list_heuristic"] = "branch_and_bound",
    time_limit_s: float = 5.0,
) -> ImpactResult:
    """F5: Post-exam failure impact analysis keeping terms 1..t0 fixed and rescheduling t0+1..end."""
    if not failed_courses:
        raise ValueError("Cần chọn ít nhất một học phần bị trượt để phân tích tác động.")

    cmap = curriculum.course_map()
    baseline_term: dict[str, int] = {}
    for t_idx, sem in enumerate(baseline.semesters, start=1):
        for code in sem:
            if code not in cmap:
                raise ValueError(f"Học phần '{code}' trong lộ trình gốc không thuộc chương trình đào tạo.")
            baseline_term[code] = t_idx

    unique_failed = tuple(dict.fromkeys(failed_courses))
    for code in unique_failed:
        if code not in baseline_term:
            raise ValueError(f"Học phần '{code}' không nằm trong lộ trình gốc.")

    failed_set = set(unique_failed)
    fail_term = max(baseline_term[c] for c in unique_failed)

    # Identify any strict descendants inside prefix terms (only possible if failed_courses span multiple terms)
    invalidated: set[str] = set(failed_set)
    changed = True
    while changed:
        changed = False
        for t_idx in range(1, fail_term + 1):
            for code in baseline.semesters[t_idx - 1]:
                if code in invalidated:
                    continue
                if any(p in invalidated for p in cmap[code].prereqs):
                    invalidated.add(code)
                    changed = True

    # Lock terms 1..fail_term: non-failed courses remain fixed in their exact semesters.
    prefix_semesters = tuple(
        tuple(c for c in baseline.semesters[t_idx - 1] if c not in invalidated)
        for t_idx in range(1, fail_term + 1)
    )
    prefix_completed = set(passed) | {c for sem in prefix_semesters for c in sem}

    # Suffix problem starts at absolute term fail_term + 1.
    suffix_start_parity = _term_parity(fail_term + 1, constraints.start_term_parity)
    suffix_forced = set(constraints.forced_courses) - prefix_completed
    if not allow_elective_substitution:
        suffix_forced |= invalidated

    suffix_min_terms = {
        c: max(1, t - fail_term)
        for c, t in constraints.min_term_for_course.items()
        if c not in prefix_completed and t > fail_term
    }

    suffix_constraints = ScheduleConstraints(
        max_courses=constraints.max_courses,
        max_credits=constraints.max_credits,
        start_term_parity=suffix_start_parity,
        forced_courses=frozenset(suffix_forced),
        min_term_for_course=suffix_min_terms,
        use_parity=constraints.use_parity,
        use_coreqs=constraints.use_coreqs,
    )

    if algorithm == "branch_and_bound":
        suffix_res = schedule_branch_and_bound(
            curriculum, suffix_constraints, passed=prefix_completed, time_limit_s=time_limit_s
        )
    else:
        suffix_res = schedule_list_heuristic(curriculum, suffix_constraints, passed=prefix_completed)

    if suffix_res.status in ("infeasible", "timeout"):
        return ImpactResult(
            failed_courses=unique_failed,
            fail_term=fail_term,
            baseline_semesters=baseline.total_semesters,
            new_semesters=0,
            delay_semesters=0,
            affected_courses=(),
            new_schedule=suffix_res,
            warning=f"Không thể xếp lại lộ trình sau khi trượt: {suffix_res.stop_reason}",
        )

    full_semesters = prefix_semesters + suffix_res.semesters
    new_total = len(full_semesters)
    delay = new_total - baseline.total_semesters

    new_lb = fail_term + suffix_res.lb
    new_ub = new_total
    new_gap = 0.0 if new_ub == 0 else max(0.0, (new_ub - new_lb) / max(1e-9, float(abs(new_ub))))

    warning = suffix_res.warning
    if delay < 0:
        shorter = (
            "Cảnh báo nghịch lý Graham hoặc lộ trình gốc chưa tối ưu: "
            f"lộ trình mới ({new_total} kỳ) ngắn hơn lộ trình gốc ({baseline.total_semesters} kỳ)."
        )
        warning = f"{shorter} {warning}" if warning else shorter

    combined_schedule = ScheduleResult(
        status=suffix_res.status,
        semesters=full_semesters,
        total_semesters=new_total,
        lb=new_lb,
        ub=new_ub,
        gap=new_gap,
        runtime_ms=suffix_res.runtime_ms,
        algorithm=suffix_res.algorithm,
        stop_reason=suffix_res.stop_reason,
        nodes_explored=suffix_res.nodes_explored,
        warning=warning,
    )

    new_term_of: dict[str, int] = {}
    for t_idx, sem in enumerate(full_semesters, start=1):
        for code in sem:
            new_term_of[code] = t_idx

    affected: list[tuple[str, int, int]] = []
    for code, new_t in new_term_of.items():
        old_t = baseline_term.get(code, 0)
        if old_t != new_t:
            affected.append((code, old_t, new_t))
    affected.sort(key=lambda item: (item[1], item[2], item[0]))

    return ImpactResult(
        failed_courses=unique_failed,
        fail_term=fail_term,
        baseline_semesters=baseline.total_semesters,
        new_semesters=new_total,
        delay_semesters=delay,
        affected_courses=tuple(affected),
        new_schedule=combined_schedule,
        warning=warning,
    )


@dataclass(frozen=True)
class FailureRiskItem:
    """Impact of failing one course from the baseline schedule."""

    code: str
    delay_semesters: int
    shifted_count: int
    earliest_term: int
    impact: ImpactResult


@dataclass(frozen=True)
class FailureRiskRanking:
    """All baseline courses ranked by their simulated failure impact."""

    total_courses: int
    delayed_courses: int
    max_delay: int
    items: tuple[FailureRiskItem, ...]


def rank_failure_risks(
    curriculum: Curriculum,
    baseline: ScheduleResult,
    constraints: ScheduleConstraints,
    passed: AbstractSet[str] = frozenset(),
    allow_elective_substitution: bool = False,
    algorithm: Literal["branch_and_bound", "list_heuristic"] = "list_heuristic",
    time_limit_per_course_s: float = 0.5,
) -> FailureRiskRanking:
    """Simulate failing each not-yet-passed baseline course and rank its downstream impact.

    Longest delay first, then most shifted courses; ties go to the earlier term, then code.

    The default list heuristic keeps a full-curriculum scan inexpensive. Exact search can
    be requested explicitly; its time limit applies independently to each course.
    """
    candidates = dict.fromkeys(
        code for semester in baseline.semesters for code in semester if code not in passed
    )
    ranked: list[FailureRiskItem] = []

    for code in candidates:
        impact = analyze_failure_impact(
            curriculum,
            baseline,
            (code,),
            constraints,
            passed=passed,
            allow_elective_substitution=allow_elective_substitution,
            algorithm=algorithm,
            time_limit_s=time_limit_per_course_s,
        )
        # Only count other baseline courses that changed term, excluding the
        # retake itself and newly introduced elective substitutes (old term 0).
        shifted_count = sum(
            other != code and old_term > 0 for other, old_term, _ in impact.affected_courses
        )
        ranked.append(
            FailureRiskItem(
                code=code,
                delay_semesters=impact.delay_semesters,
                shifted_count=shifted_count,
                earliest_term=impact.fail_term,
                impact=impact,
            )
        )

    ranked.sort(
        key=lambda item: (
            -item.delay_semesters,
            -item.shifted_count,
            item.earliest_term,
            item.code,
        ),
    )
    return FailureRiskRanking(
        total_courses=len(ranked),
        delayed_courses=sum(item.delay_semesters > 0 for item in ranked),
        max_delay=max((item.delay_semesters for item in ranked), default=0),
        items=tuple(ranked),
    )
