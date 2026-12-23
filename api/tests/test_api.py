from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from curripath_api.main import create_app


@pytest.fixture()
def client(tmp_path: Path) -> TestClient:
    db_path = tmp_path / "test_curripath.db"
    app = create_app(db_path=db_path)
    with TestClient(app) as tc:
        yield tc


def _login(client: TestClient, username: str, password: str) -> str:
    resp = client.post("/api/v1/auth/login", json={"username": username, "password": password})
    assert resp.status_code == 200, resp.text
    return str(resp.json()["access_token"])


def test_health_and_seeded_curricula(client: TestClient) -> None:
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"

    cur_list = client.get("/api/v1/curricula")
    assert cur_list.status_code == 200
    items = cur_list.json()
    assert len(items) >= 4
    slugs = {item["id"] for item in items}
    assert {"vju_cse", "vju_emjm", "uet_cs", "hust_it1"} <= slugs
    credits = {item["id"]: item["total_credits"] for item in items}
    assert [credits[i] for i in ("vju_cse", "vju_emjm", "uet_cs", "hust_it1")] == [152, 166, 136, 136]

    detail = client.get("/api/v1/curricula/vju_cse")
    assert detail.status_code == 200
    body = detail.json()
    assert body["id"] == "vju_cse"
    assert len(body["courses"]) >= 40
    assert len(body["elective_groups"]) >= 2
    quotas = {g["group_id"]: (g["required_count"], g["required_credits"]) for g in body["elective_groups"]}
    assert quotas["CHUYEN_SAU"] == (0, 21) and quotas["THE_KY_21"] == (2, None)


def test_ephemeral_validate_cycle_and_malformed_csv(client: TestClient) -> None:
    # Cyclic CSV returns explicit cycle path without 500
    cyclic_csv = (
        "code,name,credits,prereqs\n"
        "A,Môn A,3,B\n"
        "B,Môn B,3,A\n"
    ).encode("utf-8")
    res = client.post(
        "/api/v1/curricula/validate",
        files={"file": ("cyclic.csv", cyclic_csv, "text/csv")},
        data={"name": "Cyclic", "institution": "Test"},
    )
    assert res.status_code == 200
    payload = res.json()
    assert payload["valid"] is False
    assert payload["cycle"] is not None
    assert len(payload["cycle"]) >= 3
    assert payload["cycle"][0] == payload["cycle"][-1]

    # Malformed CSV returns structured 422 (never 500)
    bad_csv = b"code,name,credits\nA,Bad,-5\n"
    bad_res = client.post(
        "/api/v1/curricula/validate",
        files={"file": ("bad.csv", bad_csv, "text/csv")},
        data={"name": "Bad", "institution": "Test"},
    )
    assert bad_res.status_code == 422
    assert "issues" in bad_res.json()["detail"]

    # Valid UTF-8 BOM CSV returns valid=True with Hasse layers
    good_csv = (
        "\ufeffcode,name,credits,prereqs\n"
        "A,Toán 1,3,\n"
        "B,Toán 2,3,A\n"
    ).encode("utf-8")
    ok_res = client.post(
        "/api/v1/curricula/validate",
        files={"file": ("good.csv", good_csv, "text/csv")},
        data={"name": "Good", "institution": "Test"},
    )
    assert ok_res.status_code == 200
    ok_data = ok_res.json()
    assert ok_data["valid"] is True
    assert ok_data["hasse"]["layers"]["A"] == 0
    assert ok_data["hasse"]["layers"]["B"] == 1


def test_rbac_auth_curricula_crud_and_personal_plans(client: TestClient) -> None:
    valid_csv = b"code,name,credits,prereqs\nX1,Co so,3,\nX2,Nang cao,3,X1\n"

    # Guest cannot create shared curriculum -> 401
    r_guest = client.post(
        "/api/v1/curricula",
        files={"file": ("new.csv", valid_csv, "text/csv")},
        data={"name": "Custom CTĐT", "institution": "VJU"},
    )
    assert r_guest.status_code == 401

    # Student cannot create shared curriculum -> 403
    student_token = _login(client, "student", "student123")
    r_student = client.post(
        "/api/v1/curricula",
        headers={"Authorization": f"Bearer {student_token}"},
        files={"file": ("new.csv", valid_csv, "text/csv")},
        data={"name": "Custom CTĐT", "institution": "VJU"},
    )
    assert r_student.status_code == 403

    # Staff can create and delete shared curriculum -> 201 then 200
    staff_token = _login(client, "staff", "staff123")
    r_staff = client.post(
        "/api/v1/curricula",
        headers={"Authorization": f"Bearer {staff_token}"},
        files={"file": ("new.csv", valid_csv, "text/csv")},
        data={"name": "CTĐT Mới", "institution": "VJU"},
    )
    assert r_staff.status_code == 201
    created_id = r_staff.json()["id"]

    # Student can register a new account and save personal plan
    reg = client.post(
        "/api/v1/auth/register",
        json={"username": "sv_new", "password": "password123"},
    )
    assert reg.status_code == 201
    new_token = reg.json()["access_token"]

    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {new_token}"})
    assert me.status_code == 200
    assert me.json()["role"] == "student"

    save_plan = client.post(
        "/api/v1/plans",
        headers={"Authorization": f"Bearer {new_token}"},
        json={
            "title": "Lộ trình K2026",
            "curriculum_id": "vju_cse",
            "passed_courses": ["VJU2002", "AET2014"],
            "semesters": [["CSE3034", "CSE3003"]],
        },
    )
    assert save_plan.status_code == 201

    plans = client.get("/api/v1/plans", headers={"Authorization": f"Bearer {new_token}"})
    assert plans.status_code == 200
    assert len(plans.json()) == 1
    assert plans.json()[0]["title"] == "Lộ trình K2026"

    # Staff deletes custom curriculum
    del_res = client.delete(
        f"/api/v1/curricula/{created_id}",
        headers={"Authorization": f"Bearer {staff_token}"},
    )
    assert del_res.status_code == 200


def test_hasse_schedule_electives_impact_and_pdf_export(client: TestClient) -> None:
    # Hasse (F2)
    h_res = client.post(
        "/api/v1/curricula/vju_cse/hasse",
        json={"passed": ["PHI1006", "VJU1001", "VJU2002", "VJU2030", "AET2014"]},
    )
    assert h_res.status_code == 200
    h_data = h_res.json()
    assert h_data["status"]["AET2014"] == "completed"
    assert h_data["status"]["CSE3034"] == "eligible"
    assert h_data["status"]["CSE4050"] == "locked"

    # Schedule (F3 + N1 comparison)
    s_res = client.post(
        "/api/v1/curricula/vju_cse/schedule",
        json={
            "algorithm": "list_heuristic",
            "max_courses": 7,
            "max_credits": 22,
            "start_term_parity": "odd",
            "use_parity": True,
            "use_coreqs": True,
            "passed": [],
        },
    )
    assert s_res.status_code == 200
    s_data = s_res.json()
    assert s_data["status"] in ("optimal", "feasible")
    assert s_data["total_semesters"] >= 6
    assert s_data["official_comparison"]["official_semesters"] == 8

    # Electives (F4)
    e_res = client.post(
        "/api/v1/curricula/vju_cse/electives",
        json={
            "target_skills": ["deep_learning", "cloud", "ml", "nonexistent_skill"],
            "passed": ["AET2014"],
            "electives_only": True,
        },
    )
    assert e_res.status_code == 200
    e_data = e_res.json()
    assert "nonexistent_skill" in e_data["exact"]["uncoverable_skills"]
    assert len(e_data["exact"]["selected_courses"]) >= 2
    assert len(e_data["missing_prerequisites"]) >= 1
    assert len(e_data["bipartite_edges"]) >= 2

    # Impact (F5)
    i_res = client.post(
        "/api/v1/curricula/vju_cse/impact",
        json={
            "baseline_semesters": s_data["semesters"],
            "failed_courses": ["VJU2030"],
            "max_courses": 7,
            "max_credits": 22,
            "start_term_parity": "odd",
            "use_parity": True,
            "use_coreqs": True,
            "allow_elective_substitution": False,
            "algorithm": "list_heuristic",
        },
    )
    assert i_res.status_code == 200
    i_data = i_res.json()
    assert "VJU2030" in s_data["semesters"][i_data["fail_term"] - 1]
    assert i_data["delay_semesters"] >= 1
    assert len(i_data["affected_courses"]) >= 1

    # PDF Export (F6) — verify valid Vietnamese PDF bytes
    pdf_res = client.post(
        "/api/v1/export/pdf",
        json={
            "title": "Lộ trình học tập BCSE – Nguyễn Văn Ánh",
            "curriculum_id": "vju_cse",
            "semesters": s_data["semesters"],
            "passed": [],
            "algorithm": s_data["algorithm"],
            "total_semesters": s_data["total_semesters"],
        },
    )
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"].startswith("application/pdf")
    assert pdf_res.content.startswith(b"%PDF-")
    assert len(pdf_res.content) > 1500


def test_review_regressions_pdf_xml_escape_api_422_and_jwt_hardening(client: TestClient) -> None:
    """Regression for review #2 (PDF XML escape), #4 (electives cycle & impact unknown 422), #6 (JWT)."""
    # #2: Special XML/HTML characters in PDF fields must not crash ReportLab (no 500)
    pdf_special = client.post(
        "/api/v1/export/pdf",
        json={
            "title": "<b>Unclosed & <script>Lộ trình A < B",
            "curriculum_id": "vju_cse",
            "semesters": [["AET2014"]],
            "passed": ["VJU2002"],
            "student_name": "Nguyễn <A> & B",
        },
    )
    assert pdf_special.status_code == 200
    assert pdf_special.content.startswith(b"%PDF-")

    # #4: Electives on cyclic custom CSV returns 422 (never 500)
    cyclic_csv = "code,name,credits,prereqs,elective_group,skills\nA,A,3,B,G1,ml\nB,B,3,A,G1,nlp\n"
    e_cyc = client.post(
        "/api/v1/curricula/custom/electives",
        json={"target_skills": ["ml"], "passed": [], "electives_only": True, "custom_csv": cyclic_csv},
    )
    assert e_cyc.status_code == 422

    # #4: Impact with unknown course code in baseline_semesters returns 422 (never 500)
    imp_bad = client.post(
        "/api/v1/curricula/vju_cse/impact",
        json={
            "baseline_semesters": [["AET2014", "UNKNOWN_COURSE"]],
            "failed_courses": ["AET2014"],
        },
    )
    assert imp_bad.status_code == 422

    # #6: Malformed JWT (alg=none or non-dict payload) returns 401 cleanly
    import base64, json
    bad_hdr = base64.urlsafe_b64encode(json.dumps({"alg": "none"}).encode()).decode().rstrip("=")
    bad_pay = base64.urlsafe_b64encode(b"[]").decode().rstrip("=")
    r_bad_jwt = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {bad_hdr}.{bad_pay}.sig"},
    )
    assert r_bad_jwt.status_code == 401


def test_transcript_import_marks_passed_failed_and_unknown_courses(client: TestClient) -> None:
    grades = "Mã học phần,Điểm hệ 10,Điểm chữ\nVJU1001,8.5,A\nAET2014,3,F\nCSE3034,,\nZZZ9999,9,A\n"
    url = "/api/v1/curricula/vju_cse/transcript"
    res = client.post(url, files={"file": ("diem.csv", grades.encode("utf-8"), "text/csv")})
    assert res.status_code == 200, res.text
    assert res.json() == {
        "passed": ["VJU1001"],
        "failed": ["AET2014"],
        "pending": ["CSE3034"],
        "unknown_codes": ["ZZZ9999"],
        "issues": [],
        "has_grades": True,
    }

    unclear = client.post(url, files={"file": ("diem.csv", "code,Điểm\nVJU1001,3.5\n".encode(), "text/csv")})
    assert unclear.status_code == 422
    assert "thang 4" in unclear.json()["detail"]["issues"][0]["message"]

    custom = client.post(
        "/api/v1/curricula/custom/transcript",
        files={
            "file": ("diem.csv", b"code,grade\nX1,9\n", "text/csv"),
            "custom_csv": ("ctdt.csv", "code,name,credits\nX1,Môn X,3\n".encode(), "text/csv"),
        },
    )
    assert custom.status_code == 200 and custom.json()["passed"] == ["X1"]


def test_exact_skill_cover_is_the_integer_program(client: TestClient) -> None:
    res = client.post("/api/v1/curricula/vju_cse/electives", json={"target_skills": ["ml", "cloud", "iot"]})
    exact = res.json()["exact"]
    assert exact["algorithm"] == "ilp" and exact["status"] == "optimal"
    assert exact["lp_bound"] <= exact["total_credits"] == exact["lb"]


def test_uncertainty_monte_carlo_and_exact_mdp(client: TestClient) -> None:
    url = "/api/v1/curricula/vju_cse/uncertainty"
    body = {"fail_probs": {"VJU2030": 0.4}, "default_fail_prob": 0.1, "runs": 200}
    res = client.post(url, json=body)
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["policy"] == "list_heuristic" and data["exact_expected_semesters"] is None
    assert data["first_action"] is None and data["states_explored"] is None
    assert data["no_failure_semesters"] == 8
    assert data["no_failure_semesters"] <= data["p50_semesters"] <= data["p90_semesters"]
    assert 0.0 <= data["on_time_probability"] <= 1.0
    assert data["ci_low"] < data["expected_semesters"] < data["ci_high"]
    assert sum(d["probability"] for d in data["distribution"]) == pytest.approx(1)
    again = client.post(url, json=body).json()
    assert again["distribution"] == data["distribution"]

    # A small set of courses is solved exactly: one course is a geometric distribution.
    small = client.post(url, json={"courses": ["AET2014"], "fail_probs": {"AET2014": 0.5}, "runs": 5000}).json()
    assert small["policy"] == "mdp_exact" and small["course_count"] == 1
    assert small["exact_expected_semesters"] == pytest.approx(2)
    assert small["first_action"] == ["AET2014"]
    assert small["states_explored"] == 2
    assert small["expected_semesters"] == pytest.approx(2, abs=0.1)

    custom = {"custom_csv": "code,name,credits,prereqs\nA,Môn A,3,\nB,Môn B,3,A\n", "passed": ["A"]}
    assert client.post("/api/v1/curricula/custom/uncertainty", json=custom).json()["expected_semesters"] == 1


def test_uncertainty_rejects_bad_input(client: TestClient) -> None:
    url = "/api/v1/curricula/vju_cse/uncertainty"
    for bad in (
        {"fail_probs": {"AET2014": 1.0}},
        {"default_fail_prob": -0.1},
        {"runs": 10},
        {"fail_probs": {"ZZZ": 0.1}},
        {"courses": ["CSE3034"]},  # its prerequisite is neither passed nor planned
        {"max_credits": 1},
    ):
        assert client.post(url, json=bad).status_code == 422, bad
    cycle = {"custom_csv": "code,name,credits,prereqs\nA,Môn A,3,B\nB,Môn B,3,A\n"}
    assert client.post(url, json=cycle).status_code == 422
    assert client.post("/api/v1/curricula/nope/uncertainty", json={}).status_code == 404


def test_pareto_front_of_semesters_and_credit_spread(client: TestClient) -> None:
    url = "/api/v1/curricula/vju_cse/pareto"
    res = client.post(url, json={"max_courses": 7, "max_credits": 24})
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["status"] == "optimal"
    shortest = client.post(
        "/api/v1/curricula/vju_cse/schedule", json={"max_courses": 7, "max_credits": 24}
    ).json()["total_semesters"]
    front = [p for p in data["points"] if p["on_front"]]
    assert front[0]["schedule"]["total_semesters"] == shortest
    for a, b in zip(front, front[1:]):
        assert a["schedule"]["total_semesters"] < b["schedule"]["total_semesters"]
        assert a["std_dev"] > b["std_dev"]
    for p in data["points"]:
        schedule = p["schedule"]
        assert p["term_credits"] == schedule["official_comparison"]["per_term_credits"]
        assert max(p["term_credits"]) <= 24 and max(len(s) for s in schedule["semesters"]) <= 7
        assert p["std_lower_bound"] <= p["std_dev"] + 1e-9
        assert schedule["lb"] <= schedule["total_semesters"] == schedule["ub"]

    csv = {"custom_csv": "code,name,credits,prereqs\nA,Môn A,3,\nB,Môn B,3,\nC,Môn C,3,\n", "passed": ["C"]}
    custom = client.post("/api/v1/curricula/custom/pareto", json={**csv, "extra_semesters": 1}).json()
    assert [(p["schedule"]["total_semesters"], p["std_dev"]) for p in custom["points"]] == [(1, 0), (2, 0)]
    assert [p["on_front"] for p in custom["points"]] == [True, False]


def test_pareto_without_a_schedule_and_with_bad_input(client: TestClient) -> None:
    url = "/api/v1/curricula/vju_cse/pareto"
    none = client.post(url, json={"max_credits": 1})
    assert none.status_code == 200
    assert none.json()["status"] == "infeasible" and none.json()["points"] == []
    for bad in ({"extra_semesters": -1}, {"extra_semesters": 9}, {"time_limit_s": 0}):
        assert client.post(url, json=bad).status_code == 422, bad
    cycle = {"custom_csv": "code,name,credits,prereqs\nA,Môn A,3,B\nB,Môn B,3,A\n"}
    assert client.post("/api/v1/curricula/custom/pareto", json=cycle).status_code == 422
    assert client.post("/api/v1/curricula/nope/pareto", json={}).status_code == 404


def test_rank_all_failure_impacts_endpoint(client: TestClient) -> None:
    baseline_response = client.post(
        "/api/v1/curricula/vju_cse/schedule",
        json={"max_courses": 7, "max_credits": 22, "use_parity": True},
    )
    assert baseline_response.status_code == 200, baseline_response.text
    response = client.post(
        "/api/v1/curricula/vju_cse/impact/rank",
        json={
            "baseline_semesters": baseline_response.json()["semesters"],
            "max_courses": 7,
            "max_credits": 22,
            "use_parity": True,
        },
    )
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["total_courses"] == sum(map(len, baseline_response.json()["semesters"]))
    assert len(data["items"]) == data["total_courses"]
    assert data["delayed_courses"] == sum(i["delay_semesters"] > 0 for i in data["items"])
    assert data["max_delay"] == max(i["delay_semesters"] for i in data["items"])
    assert data["items"] == sorted(
        data["items"],
        key=lambda item: (
            item["delay_semesters"], item["shifted_count"], item["earliest_term"], item["code"],
        ),
        reverse=True,
    )
    for item in data["items"]:
        impact = item["impact"]
        assert impact["failed_courses"] == [item["code"]]
        assert impact["fail_term"] == item["earliest_term"]
        assert impact["new_schedule"]["algorithm"] == "list_heuristic"


def test_rank_failure_risks_exact_with_substitution(client: TestClient) -> None:
    path = "/api/v1/curricula/custom/impact/rank"
    body = {
        "custom_csv": (
            "code,name,credits,parity,elective_group,elective_required\n"
            "ODD,Odd,3,odd,G1,1\nEVEN,Even,3,even,G1,1\n"
        ),
        "baseline_semesters": [["ODD"]],
        "algorithm": "branch_and_bound",
        "time_limit_per_course_s": 5,
    }
    retake = client.post(path, json=body)
    assert retake.status_code == 200, retake.text
    assert retake.json()["max_delay"] == 2
    swap = client.post(path, json={**body, "allow_elective_substitution": True})
    assert swap.status_code == 200, swap.text
    item, = swap.json()["items"]
    assert item["delay_semesters"] == 1
    assert item["shifted_count"] == 0
    assert item["impact"]["new_schedule"]["algorithm"] == "branch_and_bound"
    assert item["impact"]["new_schedule"]["semesters"] == [[], ["EVEN"]]

    for invalid in (
        {"algorithm": "unknown"}, {"time_limit_per_course_s": 0},
        {"time_limit_per_course_s": 6}, {"baseline_semesters": [["X"]]},
    ):
        assert client.post(path, json={**body, **invalid}).status_code == 422
