from __future__ import annotations

import csv
import math
from io import BytesIO, StringIO
from typing import Any, Mapping, Sequence, cast

import openpyxl

from .models import (
    Course,
    Curriculum,
    CurriculumValidationError,
    ElectiveGroup,
    Parity,
    ValidationIssue,
)

VALID_PARITIES: frozenset[str] = frozenset({"any", "odd", "even"})
REQUIRED_COLUMNS: frozenset[str] = frozenset({"code", "name", "credits"})


def _clean(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _split_list(value: str) -> tuple[str, ...]:
    if not value:
        return ()
    parts: list[str] = []
    seen: set[str] = set()
    for token in value.replace("|", ";").split(";"):
        item = token.strip()
        if item and item not in seen:
            seen.add(item)
            parts.append(item)
    return tuple(parts)


def _parse_strict_int(raw: str) -> int:
    """Parse an integer string (or exact Excel integer like '3.0'), rejecting floats like '3.5' and inf/nan."""
    text = raw.strip()
    if not text:
        raise ValueError("empty")
    try:
        return int(text)
    except ValueError:
        f = float(text)
        if not math.isfinite(f) or not f.is_integer():
            raise ValueError(f"not an integer: {raw}")
        return int(f)


def _quota_text(group: ElectiveGroup) -> str:
    return f"{group.required_count} môn" if group.required_credits is None else f"{group.required_credits} tín chỉ"


def validate_curriculum(
    curriculum: Curriculum,
    row_numbers: Sequence[int] | None = None,
) -> list[ValidationIssue]:
    issues: list[ValidationIssue] = []
    seen_codes: set[str] = set()
    codes: set[str] = {c.code for c in curriculum.courses}
    group_members: dict[str, list[int]] = {}

    if not curriculum.courses:
        issues.append(ValidationIssue(row=None, field="courses", message="Chương trình đào tạo phải có ít nhất một học phần."))
        return issues

    for pos, course in enumerate(curriculum.courses):
        idx = row_numbers[pos] if row_numbers is not None and pos < len(row_numbers) else pos + 2
        if not course.code:
            issues.append(ValidationIssue(row=idx, field="code", message="Thiếu mã học phần."))
        elif course.code in seen_codes:
            issues.append(ValidationIssue(row=idx, field="code", message=f"Trùng mã học phần '{course.code}'."))
        else:
            seen_codes.add(course.code)

        if not course.name:
            issues.append(ValidationIssue(row=idx, field="name", message=f"Học phần '{course.code}' thiếu tên."))

        if course.credits <= 0:
            issues.append(ValidationIssue(row=idx, field="credits", message=f"Số tín chỉ của '{course.code}' phải > 0."))

        if course.parity not in VALID_PARITIES:
            issues.append(
                ValidationIssue(row=idx, field="parity", message=f"Giá trị parity '{course.parity}' không hợp lệ (any/odd/even).")
            )

        if course.recommended_term is not None and course.recommended_term <= 0:
            issues.append(
                ValidationIssue(row=idx, field="recommended_term", message=f"Học kỳ chuẩn của '{course.code}' phải >= 1.")
            )

        for pre in course.prereqs:
            if pre == course.code:
                issues.append(ValidationIssue(row=idx, field="prereqs", message=f"Học phần '{course.code}' không thể tự tiên quyết chính nó."))
            elif pre not in codes:
                issues.append(ValidationIssue(row=idx, field="prereqs", message=f"Tiên quyết '{pre}' của '{course.code}' không tồn tại."))

        for co in course.coreqs:
            if co == course.code:
                issues.append(ValidationIssue(row=idx, field="coreqs", message=f"Học phần '{course.code}' không thể song hành chính nó."))
            elif co not in codes:
                issues.append(ValidationIssue(row=idx, field="coreqs", message=f"Môn song hành '{co}' của '{course.code}' không tồn tại."))

        if course.elective_group:
            group_members.setdefault(course.elective_group, []).append(course.credits)

    seen_groups: set[str] = set()
    for group in curriculum.elective_groups:
        if group.group_id in seen_groups:
            issues.append(ValidationIssue(row=None, field="elective_groups", message=f"Trùng mã nhóm tự chọn '{group.group_id}'."))
        seen_groups.add(group.group_id)
        member_credits = group_members.get(group.group_id, [])
        member_count = len(member_credits)
        if group.required_credits is not None:
            problem = None
            if group.required_count != 0:
                problem = f"Nhóm tự chọn '{group.group_id}' chỉ được khai báo số môn hoặc số tín chỉ, không cả hai."
            elif group.required_credits < 0:
                problem = f"Số tín chỉ yêu cầu của nhóm '{group.group_id}' phải >= 0."
            elif group.required_credits > sum(member_credits):
                problem = (
                    f"Nhóm tự chọn '{group.group_id}' yêu cầu {group.required_credits} tín chỉ "
                    f"nhưng chỉ có {sum(member_credits)} tín chỉ."
                )
            if problem is not None:
                issues.append(ValidationIssue(row=None, field="elective_groups", message=problem))
            continue
        if group.required_count < 0:
            issues.append(ValidationIssue(row=None, field="elective_groups", message=f"Số môn yêu cầu của nhóm '{group.group_id}' phải >= 0."))
        elif group.required_count > member_count:
            issues.append(
                ValidationIssue(
                    row=None,
                    field="elective_groups",
                    message=f"Nhóm tự chọn '{group.group_id}' yêu cầu {group.required_count} môn nhưng chỉ có {member_count} môn.",
                )
            )

    return issues


def _parse_rows(
    headers: Sequence[str],
    rows: Sequence[tuple[int, Mapping[str, Any]]],
    extra_groups: Sequence[ElectiveGroup],
    name: str,
    institution: str,
) -> Curriculum:
    norm_headers = {h.strip().lower() for h in headers if h and h.strip()}
    missing = REQUIRED_COLUMNS - norm_headers
    if missing:
        raise CurriculumValidationError(
            [ValidationIssue(row=1, field="header", message=f"Thiếu cột bắt buộc: {', '.join(sorted(missing))}.")]
        )

    issues: list[ValidationIssue] = []
    courses: list[Course] = []
    course_row_nums: list[int] = []
    inferred_groups: dict[str, ElectiveGroup] = {}
    for g in extra_groups:
        if g.group_id in inferred_groups:
            issues.append(
                ValidationIssue(
                    row=None,
                    field="elective_groups",
                    message=f"Trùng mã nhóm tự chọn '{g.group_id}' trong trang elective_groups.",
                )
            )
        else:
            inferred_groups[g.group_id] = g

    for row_num, raw_row in rows:
        row = {k.strip().lower(): _clean(v) for k, v in raw_row.items() if k is not None}
        if not any(row.values()):
            continue

        code = row.get("code", "")
        cname = row.get("name", "")
        credits_str = row.get("credits", "")
        try:
            credits_val = _parse_strict_int(credits_str) if credits_str else -1
        except (ValueError, OverflowError):
            issues.append(ValidationIssue(row=row_num, field="credits", message=f"Số tín chỉ không hợp lệ: '{credits_str}'."))
            credits_val = 1

        parity_raw = (row.get("parity", "") or "any").lower()
        if parity_raw not in VALID_PARITIES:
            issues.append(ValidationIssue(row=row_num, field="parity", message=f"Parity '{parity_raw}' phải thuộc any/odd/even."))
            parity_val: Parity = "any"
        else:
            parity_val = cast(Parity, parity_raw)

        rec_str = row.get("recommended_term", "")
        rec_term: int | None = None
        if rec_str:
            try:
                rec_term = _parse_strict_int(rec_str)
            except (ValueError, OverflowError):
                issues.append(ValidationIssue(row=row_num, field="recommended_term", message=f"Học kỳ chuẩn không hợp lệ: '{rec_str}'."))

        group_id = row.get("elective_group", "") or None
        quotas = [(f, u, row[f]) for f, u in (("elective_required", "môn"), ("elective_credits", "tín chỉ")) if row.get(f)]
        if group_id and len(quotas) == 2:
            issues.append(
                ValidationIssue(
                    row=row_num,
                    field="elective_credits",
                    message=f"Nhóm '{group_id}' chỉ được khai báo elective_required hoặc elective_credits, không cả hai.",
                )
            )
        elif group_id and quotas:
            column, unit, req_str = quotas[0]
            try:
                req_val = _parse_strict_int(req_str)
            except (ValueError, OverflowError):
                issues.append(ValidationIssue(row=row_num, field=column, message=f"Số {unit} yêu cầu không hợp lệ: '{req_str}'."))
            else:
                declared = (
                    ElectiveGroup(group_id=group_id, required_count=req_val)
                    if column == "elective_required"
                    else ElectiveGroup(group_id=group_id, required_count=0, required_credits=req_val)
                )
                known = inferred_groups.setdefault(group_id, declared)
                if (known.required_count, known.required_credits) != (declared.required_count, declared.required_credits):
                    issues.append(
                        ValidationIssue(
                            row=row_num,
                            field=column,
                            message=f"Nhóm '{group_id}' khai báo số {unit} yêu cầu không thống nhất ({_quota_text(known)} vs {_quota_text(declared)}).",
                        )
                    )

        courses.append(
            Course(
                code=code,
                name=cname,
                credits=credits_val,
                prereqs=_split_list(row.get("prereqs", "")),
                coreqs=_split_list(row.get("coreqs", "")),
                parity=parity_val,
                elective_group=group_id,
                skills=_split_list(row.get("skills", "")),
                recommended_term=rec_term,
            )
        )
        course_row_nums.append(row_num)

    curriculum = Curriculum(
        name=name,
        institution=institution,
        courses=tuple(courses),
        elective_groups=tuple(inferred_groups.values()),
    )
    issues.extend(validate_curriculum(curriculum, row_numbers=course_row_nums))
    if issues:
        raise CurriculumValidationError(issues)
    return curriculum


def load_curriculum_csv(content: str | bytes, name: str = "Uploaded", institution: str = "") -> Curriculum:
    if isinstance(content, bytes):
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise CurriculumValidationError(
                [ValidationIssue(row=None, field="file", message="Tệp CSV không đúng bảng mã UTF-8 hợp lệ.")]
            ) from exc
    else:
        text = content.lstrip("\ufeff")
    reader = csv.DictReader(StringIO(text))
    headers = list(reader.fieldnames or [])
    rows = [(row_num, r) for row_num, r in enumerate(reader, start=2)]
    return _parse_rows(headers, rows, [], name=name, institution=institution)


def load_curriculum_xlsx(data: bytes, name: str = "Uploaded", institution: str = "") -> Curriculum:
    try:
        wb = openpyxl.load_workbook(BytesIO(data), data_only=True, read_only=True)
    except Exception as exc:
        raise CurriculumValidationError(
            [ValidationIssue(row=None, field="file", message=f"Không đọc được tệp Excel (.xlsx): {exc}")]
        ) from exc

    try:
        course_sheet = wb["courses"] if "courses" in wb.sheetnames else wb.worksheets[0]
        raw_iter = course_sheet.iter_rows(values_only=True)
        try:
            header_tuple = next(raw_iter)
        except StopIteration as exc:
            raise CurriculumValidationError([ValidationIssue(row=1, field="header", message="Trang tính rỗng.")]) from exc
        headers = [_clean(h) for h in header_tuple]
        rows: list[tuple[int, dict[str, Any]]] = []
        for excel_row_num, values in enumerate(raw_iter, start=2):
            if not any(v is not None and str(v).strip() for v in values):
                continue
            rows.append(
                (
                    excel_row_num,
                    {headers[i]: values[i] if i < len(values) else None for i in range(len(headers)) if headers[i]},
                )
            )

        extra_groups: list[ElectiveGroup] = []
        if "elective_groups" in wb.sheetnames:
            gs = wb["elective_groups"]
            g_iter = gs.iter_rows(values_only=True)
            g_headers = [_clean(h).lower() for h in next(g_iter, ())]
            for g_row_num, g_vals in enumerate(g_iter, start=2):
                if not any(v is not None and str(v).strip() for v in g_vals):
                    continue
                g_map = {g_headers[i]: _clean(g_vals[i]) if i < len(g_vals) else "" for i in range(len(g_headers))}
                gid = g_map.get("group_id", "")
                if not gid:
                    continue
                try:
                    req = _parse_strict_int(g_map.get("required_count", "0") or "0")
                    req_credits = _parse_strict_int(text) if (text := g_map.get("required_credits", "")) else None
                except (ValueError, OverflowError) as exc:
                    raise CurriculumValidationError(
                        [ValidationIssue(row=g_row_num, field="elective_groups", message=f"Số môn hoặc số tín chỉ yêu cầu không hợp lệ cho nhóm '{gid}'.")]
                    ) from exc
                extra_groups.append(
                    ElectiveGroup(
                        group_id=gid, required_count=req, name=g_map.get("name", ""), required_credits=req_credits
                    )
                )
    finally:
        wb.close()

    return _parse_rows(headers, rows, extra_groups, name=name, institution=institution)


def curriculum_to_csv(curriculum: Curriculum) -> str:
    buf = StringIO()
    group_count = {g.group_id: g.required_count for g in curriculum.elective_groups if g.required_credits is None}
    group_credits = {g.group_id: g.required_credits for g in curriculum.elective_groups if g.required_credits is not None}
    fieldnames = [
        "code",
        "name",
        "credits",
        "prereqs",
        "coreqs",
        "parity",
        "elective_group",
        "elective_required",
        "elective_credits",
        "skills",
        "recommended_term",
    ]
    writer = csv.DictWriter(buf, fieldnames=fieldnames, lineterminator="\n")
    writer.writeheader()
    for c in curriculum.courses:
        writer.writerow(
            {
                "code": c.code,
                "name": c.name,
                "credits": c.credits,
                "prereqs": ";".join(c.prereqs),
                "coreqs": ";".join(c.coreqs),
                "parity": c.parity,
                "elective_group": c.elective_group or "",
                "elective_required": group_count.get(c.elective_group or "", ""),
                "elective_credits": group_credits.get(c.elective_group or "", ""),
                "skills": ";".join(c.skills),
                "recommended_term": c.recommended_term if c.recommended_term is not None else "",
            }
        )
    return buf.getvalue()
