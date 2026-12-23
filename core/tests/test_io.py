from io import BytesIO
import openpyxl
import pytest

from curripath_core.io import (
    curriculum_to_csv,
    load_curriculum_csv,
    load_curriculum_xlsx,
    validate_curriculum,
)
from curripath_core.models import (
    Course,
    Curriculum,
    CurriculumValidationError,
    ElectiveGroup,
)


def test_load_valid_csv_with_elective_groups_and_roundtrip() -> None:
    csv_text = (
        "code,name,credits,prereqs,coreqs,parity,elective_group,elective_required,skills,recommended_term\n"
        "CS101,Nhap mon lap trinh,3,,,odd,,,python;logic,1\n"
        "CS102,Cau truc du lieu,4,CS101,,even,,,dsa;python,2\n"
        "EL1,Tri tue nhan tao,3,CS102,CS102,any,G1,1,ai;ml,5\n"
        "EL2,An toan thong tin,3,CS102,,odd,G1,1,security,5\n"
    )
    cur = load_curriculum_csv(csv_text, name="Demo", institution="VJU")
    assert cur.name == "Demo"
    assert cur.institution == "VJU"
    assert len(cur.courses) == 4
    cmap = cur.course_map()
    assert cmap["CS102"].prereqs == ("CS101",)
    assert cmap["EL1"].coreqs == ("CS102",)
    assert cmap["EL1"].skills == ("ai", "ml")
    assert cmap["CS101"].recommended_term == 1
    assert cur.elective_groups == (ElectiveGroup(group_id="G1", required_count=1),)
    assert validate_curriculum(cur) == []

    exported = curriculum_to_csv(cur)
    reloaded = load_curriculum_csv(exported, name="Demo", institution="VJU")
    assert reloaded == cur


def test_csv_handles_utf8_bom_whitespace_and_blank_rows() -> None:
    """Review Focus #3: Windows Excel UTF-8 BOM, stray spaces, and blank lines."""
    raw = (
        "\ufeff code , name , credits , prereqs , coreqs , parity , elective_group , skills , recommended_term \r\n"
        "  MAT101 , Giai tich 1 , 3 , , , odd , , math , 1 \r\n"
        " , , , , , , , , \r\n"
        "\r\n"
        "  MAT102 , Giai tich 2 , 3 , MAT101 , , even , , math;calculus , 2 \r\n"
    ).encode("utf-8")
    cur = load_curriculum_csv(raw, name="BOM Test")
    assert [c.code for c in cur.courses] == ["MAT101", "MAT102"]
    assert cur.courses[1].prereqs == ("MAT101",)
    assert cur.courses[1].skills == ("math", "calculus")


def test_xlsx_import_with_two_sheets_and_blank_rows() -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "courses"
    ws.append(["code", "name", "credits", "prereqs", "coreqs", "parity", "elective_group", "skills", "recommended_term"])
    ws.append(["A", "Mon A", 3, None, None, "any", None, "s1", 1])
    ws.append([None, None, None, None, None, None, None, None, None])
    ws.append(["B", "Mon B", 3, "A", None, "even", "G1", "s2", 2])
    ws.append(["C", "Mon C", 4, "A", None, "odd", "G1", "s3", 3])

    ws2 = wb.create_sheet("elective_groups")
    ws2.append(["group_id", "required_count", "name"])
    ws2.append(["G1", 1, "Tu chon chuyen nganh"])

    buf = BytesIO()
    wb.save(buf)
    cur = load_curriculum_xlsx(buf.getvalue(), name="ExcelDemo", institution="UET")
    assert [c.code for c in cur.courses] == ["A", "B", "C"]
    assert cur.elective_groups == (
        ElectiveGroup(group_id="G1", required_count=1, name="Tu chon chuyen nganh"),
    )


def test_invalid_curriculum_reports_structured_validation_issues() -> None:
    bad_csv = (
        "code,name,credits,prereqs,coreqs,parity,elective_group,elective_required\n"
        "A,Mon A,0,,,any,,\n"
        "A,Trung ma,3,UNKNOWN,,invalid_parity,G1,5\n"
    )
    with pytest.raises(CurriculumValidationError) as exc:
        load_curriculum_csv(bad_csv)
    fields = {issue.field for issue in exc.value.issues}
    assert "credits" in fields
    assert "code" in fields
    assert "parity" in fields
    assert "prereqs" in fields


def test_validate_curriculum_catches_self_prereq_and_excess_group_quota() -> None:
    cur = Curriculum(
        name="Bad",
        institution="X",
        courses=(
            Course(code="A", name="A", credits=3, prereqs=("A",), elective_group="G1"),
        ),
        elective_groups=(ElectiveGroup(group_id="G1", required_count=2),),
    )
    issues = validate_curriculum(cur)
    fields = {i.field for i in issues}
    assert "prereqs" in fields
    assert "elective_groups" in fields


def test_io_edge_cases_and_validation_branches() -> None:
    from curripath_core.io import curriculum_to_csv

    with pytest.raises(CurriculumValidationError):
        load_curriculum_csv("foo,bar\n1,2\n")

    with pytest.raises(CurriculumValidationError):
        load_curriculum_csv("code,name,credits\n\n   \n")

    bad = (
        "code,name,credits,prereqs,coreqs,parity,elective_group,skills,recommended_term\n"
        "A,Course A,abc,,,weird,,ml,0\n"
        "A,Dup A,3,,,,,ml,notint\n"
        ",No Code,3,,,,,,\n"
    )
    with pytest.raises(CurriculumValidationError) as exc_info:
        load_curriculum_csv(bad)
    fields = {i.field for i in exc_info.value.issues}
    assert {"credits", "parity", "recommended_term", "code"} <= fields

    cur = Curriculum(
        name="Edge",
        institution="T",
        courses=(
            Course(code="A", name="", credits=0, prereqs=("A",), coreqs=("MISSING",)),
        ),
        elective_groups=(
            ElectiveGroup(group_id="G1", required_count=-1),
            ElectiveGroup(group_id="G1", required_count=1),
        ),
    )
    issues = validate_curriculum(cur)
    assert len(issues) >= 5

    ok = Curriculum(
        name="OK",
        institution="T",
        courses=(
            Course(code="A", name="Alpha", credits=3, skills=("py",), recommended_term=1),
            Course(code="E1", name="Elec 1", credits=3, prereqs=("A",), elective_group="G1", skills=("ai",)),
        ),
        elective_groups=(ElectiveGroup(group_id="G1", required_count=1),),
    )
    rt = load_curriculum_csv(curriculum_to_csv(ok))
    assert len(rt.courses) == 2
    assert rt.elective_groups[0].required_count == 1


def test_review_regression_io_xlsx_row_numbers_floats_inf_and_utf8() -> None:
    """Regression for review #5: blank Excel rows preserve row numbers; inf/3.5/bad UTF-8 fail cleanly."""
    from io import BytesIO
    import openpyxl

    # Non-UTF-8 bytes raise CurriculumValidationError (not raw UnicodeDecodeError)
    with pytest.raises(CurriculumValidationError):
        load_curriculum_csv(b"\xff\xfe\x00bad")

    # Fractional credits '3.5' and 'inf' raise CurriculumValidationError (never OverflowError/truncation)
    with pytest.raises(CurriculumValidationError):
        load_curriculum_csv("code,name,credits\nA,Frac,3.5\n")
    with pytest.raises(CurriculumValidationError):
        load_curriculum_csv("code,name,credits\nA,Inf,inf\n")

    # XLSX with blank rows 3 & 4 before bad row 5 reports exact Excel row 5!
    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "courses"
    ws.append(["code", "name", "credits"])
    ws.append(["A", "Valid", 3])
    ws.append([None, None, None])
    ws.append(["", "  ", ""])
    ws.append(["B", "BadCredits", -2])
    buf = BytesIO()
    wb.save(buf)
    with pytest.raises(CurriculumValidationError) as exc_info:
        load_curriculum_xlsx(buf.getvalue())
    assert any(i.row == 5 and i.field == "credits" for i in exc_info.value.issues)

    # Duplicate elective_group id in XLSX elective_groups sheet is reported
    wb2 = openpyxl.Workbook()
    ws2 = wb2.active
    assert ws2 is not None
    ws2.title = "courses"
    ws2.append(["code", "name", "credits", "elective_group"])
    ws2.append(["E1", "Elec 1", 3, "G1"])
    ws_g = wb2.create_sheet("elective_groups")
    ws_g.append(["group_id", "required_count", "name"])
    ws_g.append(["G1", 1, "First"])
    ws_g.append(["G1", 1, "Dup"])
    buf2 = BytesIO()
    wb2.save(buf2)
    with pytest.raises(CurriculumValidationError) as exc2:
        load_curriculum_xlsx(buf2.getvalue())
    assert any(i.field == "elective_groups" for i in exc2.value.issues)


def test_groups_counted_in_credits_round_trip_in_csv_and_xlsx() -> None:
    text = (
        "code,name,credits,elective_group,elective_required,elective_credits\n"
        "A,Alpha,3,G,,5\nB,Beta,2,G,,5\nC,Gamma,3,G,,\nD,Delta,3,H,1,\n"
    )
    cur = load_curriculum_csv(text)
    assert cur.elective_groups == (ElectiveGroup("G", 0, required_credits=5), ElectiveGroup("H", 1))
    assert load_curriculum_csv(curriculum_to_csv(cur)) == cur

    wb = openpyxl.Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "courses"
    for row in (["code", "name", "credits", "elective_group"], ["A", "Alpha", 3, "G"], ["B", "Beta", 2, "G"]):
        ws.append(row)
    groups = wb.create_sheet("elective_groups")
    groups.append(["group_id", "required_count", "required_credits", "name"])
    groups.append(["G", None, 4, "Tự chọn"])
    buf = BytesIO()
    wb.save(buf)
    assert load_curriculum_xlsx(buf.getvalue()).elective_groups == (ElectiveGroup("G", 0, "Tự chọn", 4),)


@pytest.mark.parametrize(
    "rows,expected",
    [
        ("A,A,3,G,1,3\n", "không cả hai"),
        ("A,A,3,G,,x\n", "Số tín chỉ yêu cầu không hợp lệ"),
        ("A,A,3,G,,3\nB,B,3,G,,6\n", "3 tín chỉ vs 6 tín chỉ"),
        ("A,A,3,G,1,\nB,B,3,G,,3\n", "1 môn vs 3 tín chỉ"),
        ("A,A,3,G,,4\n", "yêu cầu 4 tín chỉ nhưng chỉ có 3 tín chỉ"),
        ("A,A,3,G,,-1\n", "phải >= 0"),
    ],
)
def test_bad_credit_quotas_are_reported(rows: str, expected: str) -> None:
    with pytest.raises(CurriculumValidationError, match=expected):
        load_curriculum_csv("code,name,credits,elective_group,elective_required,elective_credits\n" + rows)


def test_a_group_cannot_have_both_quotas() -> None:
    cur = Curriculum("T", "T", (Course("A", "A", 3, elective_group="G"),), (ElectiveGroup("G", 1, required_credits=3),))
    assert any("không cả hai" in i.message for i in validate_curriculum(cur))
