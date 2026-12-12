from __future__ import annotations

from io import BytesIO

import openpyxl
import pytest

from curripath_core import Course, Curriculum, CurriculumValidationError, load_transcript

CUR = Curriculum(
    name="T",
    institution="T",
    courses=tuple(Course(code=c, name=c, credits=3) for c in ("CSE1001", "CSE1002", "CSE2001", "MAT1001", "PHI1006")),
)


def test_vietnamese_export_with_titles_retakes_and_footer() -> None:
    res = load_transcript(
        (
            "﻿TRƯỜNG ĐẠI HỌC VIỆT NHẬT;;;;\n"
            "Bảng điểm cá nhân;;;;\n"
            "STT;Mã học phần;Tên học phần;Điểm thi;Điểm hệ 10;Điểm chữ\n"
            "1;CSE1001;Nhập môn;9,0;3,5;F\n"
            "2;cse 1001;Nhập môn;7;7,5;B\n"
            "3;CSE1002;Cấu trúc;9;3,9;\n"
            "4;MAT1001;Giải tích;;4,0;\n"
            "5;CSE2001;Thuật toán;;;\n"
            "6;FLF1107;Tiếng Anh;;8;B+\n"
            ";Tổng số tín chỉ;12;;;\n"
        ).encode("utf-8"),
        CUR,
    )
    assert res.passed == ("CSE1001", "MAT1001")  # the retake counts; 4.0 is a pass
    assert res.failed == ("CSE1002",)  # 9 in the exam column is not the course grade
    assert res.pending == ("CSE2001",)
    assert res.unknown_codes == ("FLF1107",)
    assert res.issues == ()


def test_excel_file_with_four_point_scale_and_result_column() -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    for row in (
        ["Mã môn", "Điểm hệ 4", "Kết quả"],
        ["CSE1001", 1, None],
        ["CSE1002", 0.5, None],
        ["CSE2001", 3.5, "Không đạt"],
        ["MAT1001", None, "Đạt"],
        ["PHI1006", 5, None],
    ):
        ws.append(row)
    buf = BytesIO()
    wb.save(buf)
    res = load_transcript(buf.getvalue(), CUR, "diem.XLSX")
    assert res.passed == ("CSE1001", "MAT1001")
    assert res.failed == ("CSE1002", "CSE2001")
    assert [(i.row, i.field) for i in res.issues] == [(6, "grade")]


def test_plain_list_of_codes_means_completed() -> None:
    res = load_transcript(b"code\nCSE1001\nPHI1006\n", CUR)
    assert res.passed == ("CSE1001", "PHI1006") and not res.has_grades


@pytest.mark.parametrize(
    ("grade", "expected"),
    [("A+", "passed"), ("D", "passed"), ("F", "failed"), ("P", "passed"), ("học lại", "failed"),
     ("I", "pending"), ("10", "passed"), ("0", "failed"), ("11", None), ("??", None), ("nan", None)],
)
def test_grade_spellings(grade: str, expected: str | None) -> None:
    res = load_transcript(f"code,grade\nCSE1001,{grade}\nCSE1002,9\n".encode(), CUR)
    found = [name for name in ("passed", "failed", "pending") if "CSE1001" in getattr(res, name)]
    assert found == ([expected] if expected else [])
    assert bool(res.issues) == (expected is None)


def test_unclear_files_are_refused_with_a_reason() -> None:
    with pytest.raises(CurriculumValidationError, match="thang 4 hay thang 10"):
        load_transcript("code,Điểm\nCSE1001,3.5\nCSE1002,2\n".encode(), CUR)
    with pytest.raises(CurriculumValidationError, match="mã học phần"):
        load_transcript(b"name,grade\nX,9\n", CUR)
    with pytest.raises(CurriculumValidationError, match="UTF-8"):
        load_transcript("Mã môn\n".encode("utf-16"), CUR)
    with pytest.raises(CurriculumValidationError, match="Excel"):
        load_transcript(b"not a zip", CUR, "x.xlsx")
