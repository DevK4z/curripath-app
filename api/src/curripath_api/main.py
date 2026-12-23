from __future__ import annotations

import os
import re
import sqlite3
import uuid
from pathlib import Path
from typing import Any, Literal

from fastapi import Depends, FastAPI, File, Form, HTTPException, Response, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware

from curripath_core import (
    MAX_EXACT_COURSES,
    Curriculum,
    CurriculumValidationError,
    CycleError,
    ScheduleConstraints,
    ScheduleResult,
    analyze_failure_impact,
    rank_failure_risks,
    compute_hasse_layers,
    curriculum_to_csv,
    find_mixed_cycle,
    load_curriculum_csv,
    load_curriculum_xlsx,
    load_transcript,
    missing_prerequisites,
    pareto_semesters_balance,
    recommend_electives_greedy,
    recommend_electives_ilp,
    schedule_branch_and_bound,
    schedule_coffman_graham,
    schedule_hu,
    schedule_list_heuristic,
    schedule_unbounded,
    simulate_mdp_monte_carlo,
    solve_mdp_exact,
)

from .auth import create_access_token, require_staff, require_user
from .db import Database, verify_password
from .schemas import (
    AffectedCourseOut,
    AuthCredentials,
    BipartiteEdgeOut,
    CourseOut,
    CurriculumDetailOut,
    CurriculumSummaryOut,
    ElectiveGroupOut,
    ElectivesRequest,
    ElectivesResponse,
    HasseRequest,
    HasseResponse,
    HealthResponse,
    ImpactRequest,
    ImpactResponse,
    FailureRiskItemOut,
    FailureRiskRankingRequest,
    FailureRiskRankingResponse,
    OfficialComparisonOut,
    ParetoPointOut,
    ParetoRequest,
    ParetoResponse,
    PdfExportRequest,
    PlanCreateRequest,
    PlanExtra,
    PlanOut,
    ScheduleRequest,
    ScheduleResponse,
    SemesterProbabilityOut,
    SkillCoverOut,
    TokenResponse,
    TranscriptResponse,
    UncertaintyRequest,
    UncertaintyResponse,
    UserOut,
    ValidationIssueOut,
    ValidateCurriculumResponse,
)


def _curriculum_to_detail(
    cid: str, cur: Curriculum, csv_content: str | None = None
) -> CurriculumDetailOut:
    all_skills = sorted({s for c in cur.courses for s in c.skills})
    return CurriculumDetailOut(
        id=cid,
        name=cur.name,
        institution=cur.institution,
        courses=[
            CourseOut(
                code=c.code,
                name=c.name,
                credits=c.credits,
                prereqs=list(c.prereqs),
                coreqs=list(c.coreqs),
                parity=c.parity,
                elective_group=c.elective_group,
                skills=list(c.skills),
                recommended_term=c.recommended_term,
            )
            for c in cur.courses
        ],
        elective_groups=[
            ElectiveGroupOut(
                group_id=g.group_id,
                required_count=g.required_count,
                required_credits=g.required_credits,
                name=g.name,
            )
            for g in cur.elective_groups
        ],
        all_skills=all_skills,
        csv_content=csv_content,
    )


def _credits_to_graduate(cur: Curriculum) -> int:
    """Mandatory courses plus the quota of each group (for a number of courses, the lightest ones)."""
    total: int = sum(c.credits for c in cur.courses if c.elective_group is None)
    for group in cur.elective_groups:
        if group.required_credits is not None:
            total += group.required_credits
            continue
        options = sorted(c.credits for c in cur.courses if c.elective_group == group.group_id)
        total += sum(options[: group.required_count])
    return total


def _curriculum_to_summary(cid: str, cur: Curriculum, is_builtin: bool) -> CurriculumSummaryOut:
    return CurriculumSummaryOut(
        id=cid,
        name=cur.name,
        institution=cur.institution,
        course_count=len(cur.courses),
        total_credits=_credits_to_graduate(cur),
        elective_group_count=len(cur.elective_groups),
        is_builtin=is_builtin,
    )


MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB


async def _read_bounded_upload(file: UploadFile) -> bytes:
    raw = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Tệp tải lên vượt quá giới hạn tối đa 10 MB.",
        )
    return raw


def _parse_uploaded_curriculum(
    filename: str, raw: bytes, name: str, institution: str
) -> Curriculum:
    lower = filename.lower()
    try:
        if lower.endswith(".xlsx"):
            return load_curriculum_xlsx(raw, name=name, institution=institution)
        return load_curriculum_csv(raw, name=name, institution=institution)
    except CurriculumValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "message": "Dữ liệu chương trình đào tạo không hợp lệ.",
                "issues": [
                    {"row": i.row, "field": i.field, "message": i.message} for i in exc.issues
                ],
            },
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "message": f"Không thể đọc tệp {filename}: {exc}",
                "issues": [{"row": None, "field": "file", "message": str(exc)}],
            },
        ) from exc


def _resolve_curriculum(
    db: Database,
    curriculum_id: str,
    custom_csv: str | None = None,
    custom_name: str = "CTĐT tải lên",
    custom_institution: str = "",
) -> Curriculum:
    if custom_csv is not None:
        try:
            return load_curriculum_csv(
                custom_csv, name=custom_name, institution=custom_institution
            )
        except CurriculumValidationError as exc:
            raise HTTPException(
                status_code=422,
                detail={
                    "message": "Dữ liệu CTĐT tùy chỉnh không hợp lệ.",
                    "issues": [
                        {"row": i.row, "field": i.field, "message": i.message}
                        for i in exc.issues
                    ],
                },
            ) from exc
        except Exception as exc:
            raise HTTPException(
                status_code=422,
                detail={"message": f"Không đọc được dữ liệu CTĐT tùy chỉnh: {exc}"},
            ) from exc

    loaded = db.load_curriculum(curriculum_id)
    if loaded is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Không tìm thấy chương trình đào tạo '{curriculum_id}'.",
        )
    return loaded[0]


def _build_schedule_response(cur: Curriculum, res: ScheduleResult) -> ScheduleResponse:
    cmap = cur.course_map()
    official_terms = [c.recommended_term for c in cur.courses if c.recommended_term is not None]
    official_semesters = max(official_terms) if official_terms else None
    per_term_credits = [
        sum(cmap[code].credits for code in sem if code in cmap) for sem in res.semesters
    ]
    saved = (
        official_semesters - res.total_semesters
        if official_semesters is not None and res.status in ("optimal", "feasible")
        else None
    )
    return ScheduleResponse(
        status=res.status,
        semesters=[list(sem) for sem in res.semesters],
        total_semesters=res.total_semesters,
        lb=res.lb,
        ub=res.ub,
        gap=res.gap,
        runtime_ms=round(res.runtime_ms, 3),
        algorithm=res.algorithm,
        stop_reason=res.stop_reason,
        nodes_explored=res.nodes_explored,
        warning=res.warning,
        official_comparison=OfficialComparisonOut(
            official_semesters=official_semesters,
            optimized_semesters=res.total_semesters,
            saved_semesters=saved,
            per_term_credits=per_term_credits,
            total_scheduled_credits=sum(per_term_credits),
        ),
    )


def create_app(db_path: Path | None = None, data_dir: Path | None = None) -> FastAPI:
    app = FastAPI(
        title="CurriPath API",
        description="Hệ thống lập lộ trình học tập tối ưu theo quan hệ tiên quyết (Đề tài 05 - Toán rời rạc VJU)",
        version="1.0.0",
    )
    cors_env = os.environ.get("CORS_ORIGINS", "*").strip()
    allow_origins = (
        ["*"]
        if not cors_env or cors_env == "*"
        else [o.strip() for o in cors_env.split(",") if o.strip()]
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allow_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    resolved_db = db_path or Path(
        os.environ.get(
            "CURRIPATH_DB_PATH",
            str(Path(__file__).resolve().parents[3] / ".curripath_data" / "curripath.db"),
        )
    )
    db = Database(db_path=resolved_db, data_dir=data_dir)
    app.state.db = db

    @app.get("/api/v1/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse(status="ok")

    # --- Auth & RBAC (F6) ---
    @app.post("/api/v1/auth/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
    def register(body: AuthCredentials) -> TokenResponse:
        try:
            user = db.create_user(body.username.strip(), body.password, role="student")
        except sqlite3.IntegrityError as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Tên đăng nhập đã tồn tại.",
            ) from exc
        token = create_access_token(int(user["id"]), str(user["username"]), str(user["role"]))
        return TokenResponse(
            access_token=token,
            user=UserOut(id=int(user["id"]), username=str(user["username"]), role="student"),
        )

    @app.post("/api/v1/auth/login", response_model=TokenResponse)
    def login(body: AuthCredentials) -> TokenResponse:
        row = db.get_user_by_username(body.username.strip())
        if row is None or not verify_password(body.password, str(row["password_hash"])):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Sai tên đăng nhập hoặc mật khẩu.",
            )
        role_val: Literal["student", "staff"] = "staff" if row["role"] == "staff" else "student"
        token = create_access_token(int(row["id"]), str(row["username"]), role_val)
        return TokenResponse(
            access_token=token,
            user=UserOut(id=int(row["id"]), username=str(row["username"]), role=role_val),
        )

    @app.get("/api/v1/auth/me", response_model=UserOut)
    def me(user: dict[str, Any] = Depends(require_user)) -> UserOut:
        role_val: Literal["student", "staff"] = "staff" if user["role"] == "staff" else "student"
        return UserOut(id=int(user["id"]), username=str(user["username"]), role=role_val)

    # --- Curricula Catalog & F1 Upload/Validation ---
    @app.get("/api/v1/curricula", response_model=list[CurriculumSummaryOut])
    def list_curricula() -> list[CurriculumSummaryOut]:
        out: list[CurriculumSummaryOut] = []
        for row in db.list_curricula():
            cur = load_curriculum_csv(
                str(row["csv_content"]),
                name=str(row["name"]),
                institution=str(row["institution"]),
            )
            out.append(_curriculum_to_summary(str(row["id"]), cur, bool(row["is_builtin"])))
        return out

    @app.get("/api/v1/curricula/{curriculum_id}", response_model=CurriculumDetailOut)
    def get_curriculum(curriculum_id: str) -> CurriculumDetailOut:
        loaded = db.load_curriculum(curriculum_id)
        if loaded is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Không tìm thấy chương trình đào tạo '{curriculum_id}'.",
            )
        cur, _row = loaded
        return _curriculum_to_detail(curriculum_id, cur)

    @app.post("/api/v1/curricula/validate", response_model=ValidateCurriculumResponse)
    async def validate_upload(
        file: UploadFile = File(...),
        name: str = Form("CTĐT tải lên"),
        institution: str = Form(""),
    ) -> ValidateCurriculumResponse:
        raw = await _read_bounded_upload(file)
        cur = _parse_uploaded_curriculum(file.filename or "upload.csv", raw, name, institution)
        nodes = [c.code for c in cur.courses]
        strict_edges = [(p, c.code) for c in cur.courses for p in c.prereqs]
        weak_edges = [(co, c.code) for c in cur.courses for co in c.coreqs]
        mixed_cycle = find_mixed_cycle(nodes, strict_edges, weak_edges)
        csv_normalized = curriculum_to_csv(cur)
        detail = _curriculum_to_detail("custom", cur, csv_content=csv_normalized)

        if mixed_cycle is not None:
            return ValidateCurriculumResponse(
                valid=False,
                message=f"Phát hiện chu trình tiên quyết/song hành: {' → '.join(mixed_cycle)}",
                cycle=mixed_cycle,
                curriculum=detail,
                hasse=None,
            )

        layout = compute_hasse_layers(cur)
        return ValidateCurriculumResponse(
            valid=True,
            message=f"CTĐT hợp lệ ({len(cur.courses)} học phần, {len(layout.hasse_edges)} cạnh Hasse, không có chu trình).",
            cycle=None,
            curriculum=detail,
            hasse=HasseResponse(
                hasse_edges=list(layout.hasse_edges),
                layers=layout.layers,
                status=layout.status,
                topo_order=list(layout.topo_order),
            ),
        )

    @app.post(
        "/api/v1/curricula",
        response_model=CurriculumSummaryOut,
        status_code=status.HTTP_201_CREATED,
    )
    async def create_curriculum(
        file: UploadFile = File(...),
        name: str = Form(...),
        institution: str = Form(""),
        _staff: dict[str, Any] = Depends(require_staff),
    ) -> CurriculumSummaryOut:
        raw = await _read_bounded_upload(file)
        cur = _parse_uploaded_curriculum(file.filename or "upload.csv", raw, name, institution)
        nodes = [c.code for c in cur.courses]
        strict_edges = [(p, c.code) for c in cur.courses for p in c.prereqs]
        weak_edges = [(co, c.code) for c in cur.courses for co in c.coreqs]
        mixed_cycle = find_mixed_cycle(nodes, strict_edges, weak_edges)
        if mixed_cycle is not None:
            raise HTTPException(
                status_code=422,
                detail={
                    "message": f"Không thể lưu CTĐT có chu trình: {' → '.join(mixed_cycle)}",
                    "cycle": mixed_cycle,
                },
            )
        slug_base = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:24] or "custom"
        cid = f"{slug_base}_{uuid.uuid4().hex[:6]}"
        csv_text = curriculum_to_csv(cur)
        db.save_curriculum(cid, name, institution, csv_text)
        return _curriculum_to_summary(cid, cur, is_builtin=False)

    @app.delete("/api/v1/curricula/{curriculum_id}")
    def delete_curriculum(
        curriculum_id: str,
        _staff: dict[str, Any] = Depends(require_staff),
    ) -> dict[str, str]:
        row = db.get_curriculum_row(curriculum_id)
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy CTĐT.")
        if bool(row["is_builtin"]):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Không thể xóa CTĐT mẫu tích hợp sẵn.",
            )
        db.delete_curriculum(curriculum_id)
        return {"deleted": curriculum_id}

    # --- F2: Hasse Diagram ---
    @app.post("/api/v1/curricula/{curriculum_id}/hasse", response_model=HasseResponse)
    def get_hasse(curriculum_id: str, body: HasseRequest) -> HasseResponse:
        cur = _resolve_curriculum(
            db, curriculum_id, body.custom_csv, body.custom_name, body.custom_institution
        )
        try:
            layout = compute_hasse_layers(cur, passed=set(body.passed))
        except CycleError as exc:
            raise HTTPException(
                status_code=422,
                detail={"message": str(exc), "cycle": exc.cycle},
            ) from exc
        return HasseResponse(
            hasse_edges=list(layout.hasse_edges),
            layers=layout.layers,
            status=layout.status,
            topo_order=list(layout.topo_order),
        )

    # --- F3: Transcript import ---
    @app.post("/api/v1/curricula/{curriculum_id}/transcript", response_model=TranscriptResponse)
    async def import_transcript(
        curriculum_id: str,
        file: UploadFile = File(...),
        custom_csv: UploadFile | None = File(None),
    ) -> TranscriptResponse:
        raw = await _read_bounded_upload(file)
        custom = (await _read_bounded_upload(custom_csv)).decode("utf-8") if custom_csv else None
        cur = _resolve_curriculum(db, curriculum_id, custom)
        try:
            res = load_transcript(raw, cur, filename=file.filename or "bang-diem.csv")
        except CurriculumValidationError as exc:
            raise HTTPException(
                status_code=422,
                detail={
                    "message": "Không đọc được bảng điểm.",
                    "issues": [
                        {"row": i.row, "field": i.field, "message": i.message} for i in exc.issues
                    ],
                },
            ) from exc
        return TranscriptResponse(
            passed=list(res.passed),
            failed=list(res.failed),
            pending=list(res.pending),
            unknown_codes=list(res.unknown_codes),
            issues=[ValidationIssueOut(row=i.row, field=i.field, message=i.message) for i in res.issues],
            has_grades=res.has_grades,
        )

    # --- F3: Optimal Semester Scheduling ---
    @app.post("/api/v1/curricula/{curriculum_id}/schedule", response_model=ScheduleResponse)
    def run_schedule(curriculum_id: str, body: ScheduleRequest) -> ScheduleResponse:
        cur = _resolve_curriculum(
            db, curriculum_id, body.custom_csv, body.custom_name, body.custom_institution
        )
        constraints = ScheduleConstraints(
            max_courses=body.max_courses,
            max_credits=body.max_credits,
            start_term_parity=body.start_term_parity,
            forced_courses=frozenset(body.forced_courses),
            use_parity=body.use_parity,
            use_coreqs=body.use_coreqs,
        )
        passed_set = set(body.passed)
        try:
            if body.algorithm == "unbounded_dp":
                res = schedule_unbounded(cur, passed=passed_set)
            elif body.algorithm == "hu":
                res = schedule_hu(cur, max_courses=body.max_courses or 5, passed=passed_set)
            elif body.algorithm == "coffman_graham":
                res = schedule_coffman_graham(
                    cur, max_courses=body.max_courses or 2, passed=passed_set
                )
            elif body.algorithm == "list_heuristic":
                res = schedule_list_heuristic(cur, constraints, passed=passed_set)
            else:
                res = schedule_branch_and_bound(
                    cur, constraints, passed=passed_set, time_limit_s=body.time_limit_s
                )
        except (CycleError, ValueError) as exc:
            raise HTTPException(
                status_code=422,
                detail={"message": str(exc)},
            ) from exc
        return _build_schedule_response(cur, res)

    # --- Extension 2: Few semesters against an even credit load (Pareto front) ---
    @app.post("/api/v1/curricula/{curriculum_id}/pareto", response_model=ParetoResponse)
    def run_pareto(curriculum_id: str, body: ParetoRequest) -> ParetoResponse:
        cur = _resolve_curriculum(
            db, curriculum_id, body.custom_csv, body.custom_name, body.custom_institution
        )
        constraints = ScheduleConstraints(
            max_courses=body.max_courses,
            max_credits=body.max_credits,
            start_term_parity=body.start_term_parity,
            forced_courses=frozenset(body.forced_courses),
            use_parity=body.use_parity,
            use_coreqs=body.use_coreqs,
        )
        try:
            res = pareto_semesters_balance(
                cur,
                constraints,
                passed=set(body.passed),
                extra_semesters=body.extra_semesters,
                time_limit_s=body.time_limit_s,
            )
        except (CycleError, ValueError) as exc:
            raise HTTPException(
                status_code=422,
                detail={"message": str(exc)},
            ) from exc
        return ParetoResponse(
            status=res.status,
            points=[
                ParetoPointOut(
                    schedule=_build_schedule_response(cur, p.schedule),
                    term_credits=list(p.term_credits),
                    std_dev=p.std_dev,
                    credit_range=p.credit_range,
                    std_lower_bound=p.std_lower_bound,
                    balance_proven=p.balance_proven,
                    on_front=p in res.front,
                )
                for p in res.points
            ],
            stop_reason=res.stop_reason,
            runtime_ms=round(res.runtime_ms, 3),
        )

    # --- F4: Career Electives Weighted Set Cover ---
    @app.post("/api/v1/curricula/{curriculum_id}/electives", response_model=ElectivesResponse)
    def run_electives(curriculum_id: str, body: ElectivesRequest) -> ElectivesResponse:
        cur = _resolve_curriculum(
            db, curriculum_id, body.custom_csv, body.custom_name, body.custom_institution
        )
        nodes = [c.code for c in cur.courses]
        strict_edges = [(p, c.code) for c in cur.courses for p in c.prereqs]
        weak_edges = [(co, c.code) for c in cur.courses for co in c.coreqs]
        cyc = find_mixed_cycle(nodes, strict_edges, weak_edges)
        if cyc is not None:
            raise HTTPException(
                status_code=422,
                detail={
                    "message": f"CTĐT chứa chu trình tiên quyết/song hành: {' → '.join(cyc)}",
                    "cycle": cyc,
                },
            )
        passed_set = set(body.passed)
        target = set(body.target_skills)
        greedy = recommend_electives_greedy(
            cur, target, passed=passed_set, electives_only=body.electives_only
        )
        exact = recommend_electives_ilp(
            cur,
            target,
            passed=passed_set,
            electives_only=body.electives_only,
            time_limit_s=body.time_limit_s,
        )
        try:
            missing = missing_prerequisites(cur, set(exact.selected_courses), passed=passed_set)
        except CycleError as exc:
            raise HTTPException(
                status_code=422,
                detail={"message": str(exc), "cycle": exc.cycle},
            ) from exc
        selected_set = set(exact.selected_courses)

        bipartite_edges: list[BipartiteEdgeOut] = []
        for c in cur.courses:
            if c.code in passed_set:
                continue
            if body.electives_only and c.elective_group is None:
                continue
            for sk in c.skills:
                if not target or sk in target:
                    bipartite_edges.append(
                        BipartiteEdgeOut(
                            course=c.code,
                            skill=sk,
                            selected=c.code in selected_set,
                        )
                    )

        all_skills = sorted({s for c in cur.courses for s in c.skills})
        return ElectivesResponse(
            greedy=SkillCoverOut(
                status=greedy.status,
                selected_courses=list(greedy.selected_courses),
                total_credits=greedy.total_credits,
                covered_skills=sorted(greedy.covered_skills),
                uncoverable_skills=sorted(greedy.uncoverable_skills),
                lb=greedy.lb,
                ub=greedy.ub,
                gap=greedy.gap,
                runtime_ms=round(greedy.runtime_ms, 3),
                algorithm=greedy.algorithm,
            ),
            exact=SkillCoverOut(
                status=exact.status,
                selected_courses=list(exact.selected_courses),
                total_credits=exact.total_credits,
                covered_skills=sorted(exact.covered_skills),
                uncoverable_skills=sorted(exact.uncoverable_skills),
                lb=exact.lb,
                ub=exact.ub,
                gap=exact.gap,
                runtime_ms=round(exact.runtime_ms, 3),
                algorithm=exact.algorithm,
                lp_bound=exact.lp_bound,
            ),
            missing_prerequisites=missing,
            bipartite_edges=bipartite_edges,
            all_skills=all_skills,
        )

    # --- F5: Post-Exam Failure Impact Analysis ---
    @app.post("/api/v1/curricula/{curriculum_id}/impact", response_model=ImpactResponse)
    def run_impact(curriculum_id: str, body: ImpactRequest) -> ImpactResponse:
        cur = _resolve_curriculum(
            db, curriculum_id, body.custom_csv, body.custom_name, body.custom_institution
        )
        baseline = ScheduleResult(
            status="feasible",
            semesters=tuple(tuple(s) for s in body.baseline_semesters),
            total_semesters=len(body.baseline_semesters),
            lb=len(body.baseline_semesters),
            ub=len(body.baseline_semesters),
            gap=0.0,
            runtime_ms=0.0,
            algorithm="baseline",
        )
        constraints = ScheduleConstraints(
            max_courses=body.max_courses,
            max_credits=body.max_credits,
            start_term_parity=body.start_term_parity,
            forced_courses=frozenset(body.forced_courses),
            use_parity=body.use_parity,
            use_coreqs=body.use_coreqs,
        )
        try:
            imp = analyze_failure_impact(
                cur,
                baseline,
                body.failed_courses,
                constraints,
                passed=set(body.passed),
                allow_elective_substitution=body.allow_elective_substitution,
                algorithm=body.algorithm,
                time_limit_s=body.time_limit_s,
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail={"message": str(exc)},
            ) from exc

        return ImpactResponse(
            failed_courses=list(imp.failed_courses),
            fail_term=imp.fail_term,
            baseline_semesters=imp.baseline_semesters,
            new_semesters=imp.new_semesters,
            delay_semesters=imp.delay_semesters,
            affected_courses=[
                AffectedCourseOut(code=c, old_term=o, new_term=n)
                for c, o, n in imp.affected_courses
            ],
            new_schedule=_build_schedule_response(cur, imp.new_schedule),
            warning=imp.warning,
        )


    @app.post(
        "/api/v1/curricula/{curriculum_id}/impact/rank",
        response_model=FailureRiskRankingResponse,
    )
    def run_impact_rank(curriculum_id: str, body: FailureRiskRankingRequest) -> FailureRiskRankingResponse:
        cur = _resolve_curriculum(
            db, curriculum_id, body.custom_csv, body.custom_name, body.custom_institution
        )
        constraints = ScheduleConstraints(
            max_courses=body.max_courses,
            max_credits=body.max_credits,
            start_term_parity=body.start_term_parity,
            forced_courses=frozenset(body.forced_courses),
            use_parity=body.use_parity,
            use_coreqs=body.use_coreqs,
        )
        baseline = ScheduleResult(
            status="feasible",
            semesters=tuple(tuple(semester) for semester in body.baseline_semesters),
            total_semesters=len(body.baseline_semesters),
            lb=len(body.baseline_semesters),
            ub=len(body.baseline_semesters),
            gap=0.0,
            runtime_ms=0.0,
            algorithm="baseline",
        )
        try:
            ranking = rank_failure_risks(
                cur,
                baseline,
                constraints,
                passed=set(body.passed),
                algorithm="list_heuristic",
                time_limit_s=min(body.time_limit_s, 1.0),
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail={"message": str(exc)}) from exc
        items: list[FailureRiskItemOut] = []
        for item in ranking.items:
            imp = item.impact
            items.append(
                FailureRiskItemOut(
                    code=item.code,
                    delay_semesters=item.delay_semesters,
                    shifted_count=item.shifted_count,
                    earliest_term=item.earliest_term,
                    impact=ImpactResponse(
                        failed_courses=list(imp.failed_courses),
                        fail_term=imp.fail_term,
                        baseline_semesters=imp.baseline_semesters,
                        new_semesters=imp.new_semesters,
                        delay_semesters=imp.delay_semesters,
                        affected_courses=[
                            AffectedCourseOut(code=c, old_term=o, new_term=n)
                            for c, o, n in imp.affected_courses
                        ],
                        new_schedule=_build_schedule_response(cur, imp.new_schedule),
                        warning=imp.warning,
                    ),
                )
            )
        return FailureRiskRankingResponse(
            total_courses=ranking.total_courses,
            delayed_courses=ranking.delayed_courses,
            max_delay=ranking.max_delay,
            items=items,
        )

    # --- Extension 1: Planning Under Uncertainty (MDP / Monte Carlo) ---
    @app.post("/api/v1/curricula/{curriculum_id}/uncertainty", response_model=UncertaintyResponse)
    def run_uncertainty(curriculum_id: str, body: UncertaintyRequest) -> UncertaintyResponse:
        cur = _resolve_curriculum(
            db, curriculum_id, body.custom_csv, body.custom_name, body.custom_institution
        )
        constraints = ScheduleConstraints(
            max_courses=body.max_courses,
            max_credits=body.max_credits,
            start_term_parity=body.start_term_parity,
            forced_courses=frozenset(body.forced_courses),
            use_parity=body.use_parity,
            use_coreqs=body.use_coreqs,
        )
        passed_set = set(body.passed)
        try:
            if body.courses is not None:
                courses = set(body.courses) - passed_set
            else:
                plan = schedule_list_heuristic(cur, constraints, passed=passed_set)
                if plan.status not in ("optimal", "feasible"):
                    raise ValueError(plan.stop_reason)
                courses = {c for sem in plan.semesters for c in sem}
            exact = None
            if len(courses) <= MAX_EXACT_COURSES:
                exact = solve_mdp_exact(
                    cur, constraints, body.fail_probs, body.default_fail_prob, passed_set, courses
                )
            sim = simulate_mdp_monte_carlo(
                cur,
                constraints,
                body.fail_probs,
                body.default_fail_prob,
                passed_set,
                courses,
                runs=body.runs,
                seed=body.seed,
                policy=exact.policy if exact else None,
            )
        except ValueError as exc:
            raise HTTPException(
                status_code=422,
                detail={"message": str(exc)},
            ) from exc

        return UncertaintyResponse(
            expected_semesters=sim.expected_semesters,
            ci_low=sim.ci_low,
            ci_high=sim.ci_high,
            std_dev=sim.std_dev,
            distribution=[
                SemesterProbabilityOut(semesters=h, probability=p) for h, p in sim.distribution
            ],
            no_failure_semesters=sim.no_failure_semesters,
            exact_expected_semesters=exact.expected_semesters if exact else None,
            first_action=list(exact.first_action) if exact else None,
            states_explored=exact.states_explored if exact else None,
            p50_semesters=sim.p50_semesters,
            p90_semesters=sim.p90_semesters,
            on_time_probability=sim.on_time_probability,
            policy=sim.policy,
            course_count=len(sim.courses),
            runs=sim.runs,
            seed=sim.seed,
            runtime_ms=round(sim.runtime_ms + (exact.runtime_ms if exact else 0.0), 3),
        )

    # --- F6: Personal Plans & Vietnamese PDF Export ---
    @app.post("/api/v1/plans", response_model=PlanOut, status_code=status.HTTP_201_CREATED)
    def save_plan(
        body: PlanCreateRequest,
        user: dict[str, Any] = Depends(require_user),
    ) -> PlanOut:
        created = db.create_plan(
            user_id=int(user["id"]),
            title=body.title,
            curriculum_id=body.curriculum_id,
            passed_courses=body.passed_courses,
            semesters=body.semesters,
            notes=body.notes,
            extra=body.model_dump(include=set(PlanExtra.model_fields)),
        )
        return PlanOut(**created)

    @app.get("/api/v1/plans", response_model=list[PlanOut])
    def list_plans(user: dict[str, Any] = Depends(require_user)) -> list[PlanOut]:
        return [PlanOut(**row) for row in db.list_plans(int(user["id"]))]

    @app.delete("/api/v1/plans/{plan_id}")
    def delete_plan(plan_id: int, user: dict[str, Any] = Depends(require_user)) -> dict[str, int]:
        deleted = db.delete_plan(int(user["id"]), plan_id)
        if not deleted:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy lộ trình.")
        return {"deleted": plan_id}

    @app.post("/api/v1/export/pdf")
    def export_pdf(body: PdfExportRequest) -> Response:
        cur = _resolve_curriculum(
            db, body.curriculum_id, body.custom_csv, body.custom_name, body.custom_institution
        )
        # Imported on first use: the in-browser version downloads ReportLab only when it is needed.
        from .pdf_export import build_roadmap_pdf

        pdf_bytes = build_roadmap_pdf(
            title=body.title,
            curriculum=cur,
            semesters=body.semesters,
            passed=body.passed,
            algorithm=body.algorithm,
            student_name=body.student_name,
        )
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": 'attachment; filename="curripath-roadmap.pdf"'},
        )

    return app


app = create_app()
