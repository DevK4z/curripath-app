"""Read a student's grade file (F3): which courses are passed, failed or still without a grade.

University exports differ, so columns are recognised by name (Vietnamese or English, with or without
accents) and title lines above the header are skipped. Nothing is guessed silently: a grade that
cannot be read and a code outside the curriculum are both reported.
"""

from __future__ import annotations

import csv
import math
import re
import unicodedata
from dataclasses import dataclass
from io import BytesIO, StringIO
from typing import Literal, Sequence

import openpyxl

from .models import Curriculum, CurriculumValidationError, ValidationIssue

Outcome = Literal["passed", "failed", "pending"]
_Kind = Literal["code", "result", "letter", "ten", "four", "score"]

# Passing marks of Circular 08/2021/TT-BGDDT: D, i.e. 4.0 out of 10 or 1.0 out of 4.
PASS_TEN = 4.0
PASS_FOUR = 1.0
_HEADER_SEARCH_ROWS = 30

_CODE_HEADERS = {
    "ma", "ma hoc phan", "ma hp", "ma mon", "ma mon hoc", "ma mh", "mahp", "mamh",
    "code", "course code", "course id", "course",
}
_SCORE_HEADERS = {
    "diem", "diem so", "diem tong ket", "diem tk", "diem hoc phan", "diem hp", "diem mon hoc",
    "tong ket", "grade", "score", "mark", "final grade",
}
_RESULT_HEADERS = {"ket qua", "ket qua hoc tap", "trang thai", "result", "status"}
_LETTER_HEADERS = {"diem chu", "xep loai", "diem he chu", "letter", "letter grade"}
_PARTIAL = re.compile(r"\b(qua trinh|qt|thi|giua ky|cuoi ky|chuyen can|thanh phan|gk|ck|cc)\b")

_PASS_WORDS = {
    "dat", "pass", "passed", "p", "qua", "hoan thanh", "mien", "cong nhan", "m", "r",
    "xuat sac", "gioi", "kha", "trung binh kha", "trung binh", "trung binh yeu",
}
_FAIL_WORDS = {"khong dat", "chua dat", "fail", "failed", "truot", "rot", "hoc lai", "ko dat", "kd", "kem"}
_PENDING_WORDS = {"i", "x", "w", "dang hoc", "chua co diem", "in progress", "hoan thi", "rut"}
_LETTER = re.compile(r"^([ABCD][+-]?|F[+]?)$")


@dataclass(frozen=True)
class Transcript:
    passed: tuple[str, ...]
    failed: tuple[str, ...]
    pending: tuple[str, ...]
    unknown_codes: tuple[str, ...]
    issues: tuple[ValidationIssue, ...]
    has_grades: bool


def _plain(value: object) -> str:
    """Lower case, no accents, single spaces: 'Mã học phần' -> 'ma hoc phan'."""
    text = unicodedata.normalize("NFD", str(value if value is not None else "").lower().replace("đ", "d"))
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def _column_kind(header: object) -> _Kind | None:
    h = _plain(header)
    if h in _CODE_HEADERS:
        return "code"
    if h in _RESULT_HEADERS:
        return "result"
    if h in _LETTER_HEADERS:
        return "letter"
    if _PARTIAL.search(h):
        return None
    if re.search(r"\b(he|thang|thang diem)? ?10\b", h):
        return "ten"
    if re.search(r"\b(he|thang|thang diem) ?4\b", h) or h == "diem 4":
        return "four"
    return "score" if h in _SCORE_HEADERS else None


def _number(text: str) -> float | None:
    try:
        value = float(text.replace(",", "."))
    except ValueError:
        return None
    return value if math.isfinite(value) else None


def _read_grade(text: str, kind: _Kind) -> Outcome | None:
    """Outcome of one grade cell, or None when it cannot be understood."""
    words = _plain(text)
    if words in _FAIL_WORDS:
        return "failed"
    if words in _PASS_WORDS:
        return "passed"
    if words in _PENDING_WORDS:
        return "pending"
    letter = text.strip().upper()
    if _LETTER.match(letter):
        return "failed" if letter.startswith("F") else "passed"
    value = _number(text)
    if value is None or kind in ("letter", "result"):
        return None
    top, needed = (4.0, PASS_FOUR) if kind == "four" else (10.0, PASS_TEN)
    if not 0 <= value <= top:
        return None
    return "passed" if value >= needed else "failed"


def _fail(message: str, row: int | None = None, field: str = "file") -> CurriculumValidationError:
    return CurriculumValidationError([ValidationIssue(row=row, field=field, message=message)])


def _csv_rows(data: bytes) -> list[list[str]]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise _fail("Tệp CSV không đúng bảng mã UTF-8. Hãy lưu lại dạng “CSV UTF-8” hoặc .xlsx.") from exc
    sample = "\n".join(text.splitlines()[:_HEADER_SEARCH_ROWS])
    delimiter = max(",;\t", key=sample.count)
    return [[cell.strip() for cell in row] for row in csv.reader(StringIO(text), delimiter=delimiter)]


def _xlsx_rows(data: bytes) -> list[list[str]]:
    try:
        workbook = openpyxl.load_workbook(BytesIO(data), data_only=True, read_only=True)
    except Exception as exc:
        raise _fail(f"Không đọc được tệp Excel (.xlsx): {exc}") from exc
    try:
        return [
            ["" if cell is None else str(cell).strip() for cell in row]
            for row in workbook.worksheets[0].iter_rows(values_only=True)
        ]
    finally:
        workbook.close()


def _find_header(rows: Sequence[Sequence[str]]) -> tuple[int, int, list[tuple[_Kind, int]]]:
    """Return (header row index, code column, grade columns from most to least explicit)."""
    for index, row in enumerate(rows[:_HEADER_SEARCH_ROWS]):
        kinds = [_column_kind(cell) for cell in row]
        if "code" not in kinds:
            continue
        rank: tuple[_Kind, ...] = ("result", "letter", "ten", "four", "score")
        grades = [(kind, col) for kind in rank for col, k in enumerate(kinds) if k == kind]
        return index, kinds.index("code"), grades
    raise _fail("Không tìm thấy cột mã học phần. Hãy đặt tên cột là “Mã học phần” hoặc “code”.", 1, "header")


def load_transcript(data: bytes, curriculum: Curriculum, filename: str = "bang-diem.csv") -> Transcript:
    """Read a .csv or .xlsx grade file against `curriculum`.

    A course taken several times counts as passed once any attempt passes. A file without any grade
    column is a plain list of completed courses. Raises CurriculumValidationError if unreadable.
    """
    rows = _xlsx_rows(data) if filename.lower().endswith(".xlsx") else _csv_rows(data)
    header, code_col, grade_cols = _find_header(rows)

    def cell(row: Sequence[str], col: int) -> str:
        return row[col] if col < len(row) else ""

    body = [(number, row) for number, row in enumerate(rows[header + 1 :], start=header + 2) if cell(row, code_col)]
    # "Điểm" alone does not say its scale. 3.5 fails out of 10 but is a B+ out of 4, so ask.
    if grade_cols and all(kind == "score" for kind, _ in grade_cols):
        values = [v for _, row in body for _, col in grade_cols if (v := _number(cell(row, col))) is not None]
        if values and max(values) <= 4.0:
            raise _fail(
                "Chưa rõ điểm theo thang 4 hay thang 10. Hãy đổi tên cột thành “Điểm hệ 4” hoặc “Điểm hệ 10”.",
                header + 1,
                "header",
            )

    by_code = {c.code.upper(): c.code for c in curriculum.courses}
    outcomes: dict[str, set[Outcome]] = {}
    unknown: dict[str, None] = {}
    issues: list[ValidationIssue] = []
    for number, row in body:
        raw_code = re.sub(r"\s+", "", cell(row, code_col)).upper()
        outcome: Outcome | None = "pending" if grade_cols else "passed"
        for kind, col in grade_cols:
            text = cell(row, col)
            if text:
                outcome = _read_grade(text, kind)
                if outcome is None:
                    issues.append(
                        ValidationIssue(number, "grade", f"Không hiểu điểm “{text}” của {raw_code}, đã bỏ qua dòng này.")
                    )
                break
        code = by_code.get(raw_code)
        if code is None:
            # Footer lines such as "Tổng số tín chỉ" are not course codes.
            if re.search(r"\d", raw_code) and len(raw_code) <= 16:
                unknown[raw_code] = None
            continue
        if outcome is not None:
            outcomes.setdefault(code, set()).add(outcome)

    def having(outcome: Outcome, *better: Outcome) -> tuple[str, ...]:
        return tuple(
            c.code
            for c in curriculum.courses
            if outcome in outcomes.get(c.code, set()) and not outcomes[c.code] & set(better)
        )

    return Transcript(
        passed=having("passed"),
        failed=having("failed", "passed"),
        pending=having("pending", "passed", "failed"),
        unknown_codes=tuple(unknown),
        issues=tuple(issues),
        has_grades=bool(grade_cols),
    )
