from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    status: str = "ok"
    service: str = "curripath-api"


class AuthCredentials(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=6, max_length=128)


class UserOut(BaseModel):
    id: int
    username: str
    role: Literal["student", "staff"]


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class CourseOut(BaseModel):
    code: str
    name: str
    credits: int
    prereqs: list[str]
    coreqs: list[str]
    parity: Literal["any", "odd", "even"]
    elective_group: str | None = None
    skills: list[str]
    recommended_term: int | None = None


class ElectiveGroupOut(BaseModel):
    group_id: str
    required_count: int
    required_credits: int | None = None
    name: str = ""


class CurriculumSummaryOut(BaseModel):
    id: str
    name: str
    institution: str
    course_count: int
    total_credits: int
    elective_group_count: int
    is_builtin: bool


class CurriculumDetailOut(BaseModel):
    id: str
    name: str
    institution: str
    courses: list[CourseOut]
    elective_groups: list[ElectiveGroupOut]
    all_skills: list[str]
    csv_content: str | None = None


class HasseRequest(BaseModel):
    passed: list[str] = Field(default_factory=list)
    custom_csv: str | None = None
    custom_name: str = "CTĐT tải lên"
    custom_institution: str = ""


class HasseResponse(BaseModel):
    hasse_edges: list[tuple[str, str]]
    layers: dict[str, int]
    status: dict[str, Literal["completed", "eligible", "locked"]]
    topo_order: list[str]


class ValidateCurriculumResponse(BaseModel):
    valid: bool
    message: str
    cycle: list[str] | None = None
    curriculum: CurriculumDetailOut | None = None
    hasse: HasseResponse | None = None


class ValidationIssueOut(BaseModel):
    row: int | None
    field: str
    message: str


class TranscriptResponse(BaseModel):
    passed: list[str]
    failed: list[str]
    pending: list[str]
    unknown_codes: list[str]
    issues: list[ValidationIssueOut]
    has_grades: bool


class OfficialComparisonOut(BaseModel):
    official_semesters: int | None
    optimized_semesters: int
    saved_semesters: int | None
    per_term_credits: list[int]
    total_scheduled_credits: int


class ScheduleRequest(BaseModel):
    algorithm: Literal[
        "unbounded_dp",
        "hu",
        "coffman_graham",
        "list_heuristic",
        "branch_and_bound",
    ] = "branch_and_bound"
    max_courses: int | None = Field(default=7, ge=1, le=30)
    max_credits: int | None = Field(default=22, ge=1, le=60)
    start_term_parity: Literal["odd", "even"] = "odd"
    use_parity: bool = True
    use_coreqs: bool = True
    forced_courses: list[str] = Field(default_factory=list)
    passed: list[str] = Field(default_factory=list)
    time_limit_s: float = Field(default=5.0, ge=0.2, le=30.0)
    custom_csv: str | None = None
    custom_name: str = "CTĐT tải lên"
    custom_institution: str = ""


class ScheduleResponse(BaseModel):
    status: Literal["optimal", "feasible", "infeasible", "timeout"]
    semesters: list[list[str]]
    total_semesters: int
    lb: int
    ub: int | None
    gap: float | None
    runtime_ms: float
    algorithm: str
    stop_reason: str
    nodes_explored: int
    warning: str | None = None
    official_comparison: OfficialComparisonOut


class ParetoRequest(BaseModel):
    """Same constraints as a schedule; `extra_semesters` is how far past the shortest length to look."""

    max_courses: int | None = Field(default=7, ge=1, le=30)
    max_credits: int | None = Field(default=22, ge=1, le=60)
    start_term_parity: Literal["odd", "even"] = "odd"
    use_parity: bool = True
    use_coreqs: bool = True
    forced_courses: list[str] = Field(default_factory=list)
    passed: list[str] = Field(default_factory=list)
    extra_semesters: int = Field(default=2, ge=0, le=4)
    time_limit_s: float = Field(default=5.0, ge=0.2, le=30.0)
    custom_csv: str | None = None
    custom_name: str = "CTĐT tải lên"
    custom_institution: str = ""


class ParetoPointOut(BaseModel):
    schedule: ScheduleResponse
    term_credits: list[int]
    std_dev: float
    credit_range: int
    std_lower_bound: float
    balance_proven: bool
    on_front: bool


class ParetoResponse(BaseModel):
    status: Literal["optimal", "feasible", "infeasible", "timeout"]
    points: list[ParetoPointOut]
    stop_reason: str
    runtime_ms: float


class ElectivesRequest(BaseModel):
    target_skills: list[str] = Field(default_factory=list)
    passed: list[str] = Field(default_factory=list)
    electives_only: bool = True
    time_limit_s: float = Field(default=5.0, ge=0.2, le=30.0)
    custom_csv: str | None = None
    custom_name: str = "CTĐT tải lên"
    custom_institution: str = ""


class SkillCoverOut(BaseModel):
    status: Literal["optimal", "feasible", "infeasible", "timeout"]
    selected_courses: list[str]
    total_credits: int
    covered_skills: list[str]
    uncoverable_skills: list[str]
    lb: float
    ub: float | None
    gap: float | None
    runtime_ms: float
    algorithm: str
    lp_bound: float | None = None


class BipartiteEdgeOut(BaseModel):
    course: str
    skill: str
    selected: bool


class ElectivesResponse(BaseModel):
    greedy: SkillCoverOut
    exact: SkillCoverOut
    missing_prerequisites: list[str]
    bipartite_edges: list[BipartiteEdgeOut]
    all_skills: list[str]


class ImpactRequest(BaseModel):
    baseline_semesters: list[list[str]]
    failed_courses: list[str] = Field(min_length=1)
    max_courses: int | None = Field(default=7, ge=1, le=30)
    max_credits: int | None = Field(default=22, ge=1, le=60)
    start_term_parity: Literal["odd", "even"] = "odd"
    use_parity: bool = True
    use_coreqs: bool = True
    forced_courses: list[str] = Field(default_factory=list)
    passed: list[str] = Field(default_factory=list)
    allow_elective_substitution: bool = False
    algorithm: Literal["branch_and_bound", "list_heuristic"] = "branch_and_bound"
    time_limit_s: float = Field(default=5.0, ge=0.2, le=30.0)
    custom_csv: str | None = None
    custom_name: str = "CTĐT tải lên"
    custom_institution: str = ""


class AffectedCourseOut(BaseModel):
    code: str
    old_term: int
    new_term: int


class ImpactResponse(BaseModel):
    failed_courses: list[str]
    fail_term: int
    baseline_semesters: int
    new_semesters: int
    delay_semesters: int
    affected_courses: list[AffectedCourseOut]
    new_schedule: ScheduleResponse
    warning: str | None = None


class FailureRiskRankingRequest(BaseModel):
    baseline_semesters: list[list[str]]
    max_courses: int | None = Field(default=7, ge=1, le=30)
    max_credits: int | None = Field(default=22, ge=1, le=60)
    start_term_parity: Literal["odd", "even"] = "odd"
    use_parity: bool = True
    use_coreqs: bool = True
    forced_courses: list[str] = Field(default_factory=list)
    passed: list[str] = Field(default_factory=list)
    time_limit_s: float = Field(default=1.0, ge=0.2, le=1.0)
    custom_csv: str | None = None
    custom_name: str = "CTĐT tải lên"
    custom_institution: str = ""


class FailureRiskItemOut(BaseModel):
    code: str
    delay_semesters: int
    shifted_count: int
    earliest_term: int
    impact: ImpactResponse


class FailureRiskRankingResponse(BaseModel):
    total_courses: int
    delayed_courses: int
    max_delay: int
    items: list[FailureRiskItemOut]


class UncertaintyRequest(BaseModel):
    """`courses` is the set to pass (C'); without it the server picks the electives itself."""

    courses: list[str] | None = None
    fail_probs: dict[str, Annotated[float, Field(ge=0.0, le=0.95)]] = Field(default_factory=dict)
    default_fail_prob: float = Field(default=0.0, ge=0.0, le=0.95)
    runs: int = Field(default=1000, ge=100, le=5000)
    seed: int = 2026
    max_courses: int | None = Field(default=7, ge=1, le=30)
    max_credits: int | None = Field(default=22, ge=1, le=60)
    start_term_parity: Literal["odd", "even"] = "odd"
    use_parity: bool = True
    use_coreqs: bool = True
    forced_courses: list[str] = Field(default_factory=list)
    passed: list[str] = Field(default_factory=list)
    custom_csv: str | None = None
    custom_name: str = "CTĐT tải lên"
    custom_institution: str = ""


class SemesterProbabilityOut(BaseModel):
    semesters: int
    probability: float


class UncertaintyResponse(BaseModel):
    expected_semesters: float
    ci_low: float
    ci_high: float
    std_dev: float
    distribution: list[SemesterProbabilityOut]
    no_failure_semesters: int
    exact_expected_semesters: float | None = None
    first_action: list[str] | None = None
    states_explored: int | None = None
    p50_semesters: int | None = None
    p90_semesters: int | None = None
    on_time_probability: float | None = None
    policy: Literal["mdp_exact", "list_heuristic"]
    course_count: int
    runs: int
    seed: int
    runtime_ms: float


class PlanExtra(BaseModel):
    """What is needed to reopen a plan exactly: its settings, and the file it was made from."""

    start_term_parity: Literal["odd", "even"] = "odd"
    algorithm: str = Field(default="", max_length=64)
    custom_csv: str | None = Field(default=None, max_length=2_000_000)
    custom_name: str = Field(default="", max_length=300)
    custom_institution: str = Field(default="", max_length=300)


class PlanCreateRequest(PlanExtra):
    title: str = Field(min_length=1, max_length=120)
    curriculum_id: str
    passed_courses: list[str] = Field(default_factory=list)
    semesters: list[list[str]] = Field(default_factory=list)
    notes: str = ""


class PlanOut(PlanExtra):
    id: int
    title: str
    curriculum_id: str
    passed_courses: list[str]
    semesters: list[list[str]]
    notes: str
    created_at: str


class PdfExportRequest(BaseModel):
    title: str = "Lộ trình học tập CurriPath"
    curriculum_id: str = "vju_cse"
    semesters: list[list[str]]
    passed: list[str] = Field(default_factory=list)
    algorithm: str = "branch_and_bound"
    total_semesters: int | None = None
    student_name: str = ""
    custom_csv: str | None = None
    custom_name: str = "CTĐT tải lên"
    custom_institution: str = ""
