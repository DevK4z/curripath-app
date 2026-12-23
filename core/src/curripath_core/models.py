from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

Parity = Literal["any", "odd", "even"]
TermParity = Literal["odd", "even"]
SolveStatus = Literal["optimal", "feasible", "infeasible", "timeout"]


@dataclass(frozen=True)
class Course:
    code: str
    name: str
    credits: int
    prereqs: tuple[str, ...] = ()
    coreqs: tuple[str, ...] = ()
    parity: Parity = "any"
    elective_group: str | None = None
    skills: tuple[str, ...] = ()
    recommended_term: int | None = None


@dataclass(frozen=True)
class ElectiveGroup:
    """Quota of a group: exactly `required_count` courses, or at least `required_credits` credits.

    A group counted in credits leaves `required_count` at 0; the quota is then met with no spare course.
    """

    group_id: str
    required_count: int
    name: str = ""
    required_credits: int | None = None


@dataclass(frozen=True)
class Curriculum:
    name: str
    institution: str
    courses: tuple[Course, ...]
    elective_groups: tuple[ElectiveGroup, ...] = ()

    def course_map(self) -> dict[str, Course]:
        return {c.code: c for c in self.courses}

    def group_map(self) -> dict[str, ElectiveGroup]:
        return {g.group_id: g for g in self.elective_groups}


@dataclass(frozen=True)
class ValidationIssue:
    row: int | None
    field: str
    message: str


class CurriculumValidationError(ValueError):
    def __init__(self, issues: list[ValidationIssue] | tuple[ValidationIssue, ...]) -> None:
        self.issues = tuple(issues)
        summary = "; ".join(
            f"dòng {i.row} ({i.field}): {i.message}" if i.row is not None else f"({i.field}): {i.message}"
            for i in self.issues
        )
        super().__init__(summary)


@dataclass(frozen=True)
class ScheduleConstraints:
    max_courses: int | None = None
    max_credits: int | None = None
    start_term_parity: TermParity = "odd"
    forced_courses: frozenset[str] = frozenset()
    min_term_for_course: dict[str, int] = field(default_factory=dict)
    use_parity: bool = True
    use_coreqs: bool = True


@dataclass(frozen=True)
class ScheduleResult:
    status: SolveStatus
    semesters: tuple[tuple[str, ...], ...]
    total_semesters: int
    lb: int
    ub: int | None
    gap: float | None
    runtime_ms: float
    algorithm: str
    stop_reason: str = ""
    nodes_explored: int = 0
    warning: str | None = None


@dataclass(frozen=True)
class SkillCoverResult:
    status: SolveStatus
    selected_courses: tuple[str, ...]
    total_credits: int
    covered_skills: frozenset[str]
    uncoverable_skills: frozenset[str]
    lb: float
    ub: float | None
    gap: float | None
    runtime_ms: float
    algorithm: str
    lp_bound: float | None = None
    nodes_explored: int = 0


@dataclass(frozen=True)
class ImpactResult:
    failed_courses: tuple[str, ...]
    fail_term: int
    baseline_semesters: int
    new_semesters: int
    delay_semesters: int
    affected_courses: tuple[tuple[str, int, int], ...]
    new_schedule: ScheduleResult
    warning: str | None = None


@dataclass(frozen=True)
class MdpExactResult:
    """`policy` maps (courses passed, parity of the coming semester) to the courses to take."""

    expected_semesters: float
    courses: tuple[str, ...]
    policy: dict[tuple[frozenset[str], TermParity], tuple[str, ...]]
    first_action: tuple[str, ...]
    states_explored: int
    runtime_ms: float


@dataclass(frozen=True)
class MonteCarloResult:
    """`ci_low` and `ci_high` bound the mean, not the outcome of one student."""

    expected_semesters: float
    ci_low: float
    ci_high: float
    std_dev: float
    distribution: tuple[tuple[int, float], ...]
    no_failure_semesters: int
    courses: tuple[str, ...]
    runs: int
    seed: int
    policy: Literal["mdp_exact", "list_heuristic"]
    runtime_ms: float
    p50_semesters: int = 0
    p90_semesters: int = 0
    on_time_probability: float = 0.0


@dataclass(frozen=True)
class ParetoPoint:
    """One schedule seen as (number of semesters, spread of the credits per semester).

    `std_lower_bound` holds for every schedule of the same courses and length, valid or not, so
    `balance_proven` means that no schedule of this length is more even.
    """

    schedule: ScheduleResult
    term_credits: tuple[int, ...]
    std_dev: float
    credit_range: int
    std_lower_bound: float
    balance_proven: bool


@dataclass(frozen=True)
class ParetoResult:
    """`front` is the non-dominated part of `points`, in increasing number of semesters."""

    status: SolveStatus
    points: tuple[ParetoPoint, ...]
    front: tuple[ParetoPoint, ...]
    stop_reason: str
    runtime_ms: float
