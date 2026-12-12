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
    group_id: str
    required_count: int
    name: str = ""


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
