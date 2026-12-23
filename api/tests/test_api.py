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
            "failed_courses": ["AET2014"],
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
    assert i_data["fail_term"] == 1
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
    assert data["no_failure_semesters"] == 8
    assert data["ci_low"] < data["expected_semesters"] < data["ci_high"]
    assert sum(d["probability"] for d in data["distribution"]) == pytest.approx(1)
    again = client.post(url, json=body).json()
    assert again["distribution"] == data["distribution"]

    # A small set of courses is solved exactly: one course is a geometric distribution.
    small = client.post(url, json={"courses": ["AET2014"], "fail_probs": {"AET2014": 0.5}, "runs": 5000}).json()
    assert small["policy"] == "mdp_exact" and small["course_count"] == 1
    assert small["exact_expected_semesters"] == pytest.approx(2)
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


def test_pareto_frontier_endpoint_and_errors(client: TestClient) -> None:
    url = "/api/v1/curricula/vju_cse/pareto"
    body = {
        "max_courses": 7,
        "max_credits": 22,
        "start_term_parity": "odd",
        "use_parity": True,
        "use_coreqs": True,
        "preferences": {"CSE3034": 5, "AET2014": 3},
        "balance_metric": "std",
        "extra_terms": 3,
    }
    res = client.post(url, json=body)
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["balance_metric"] == "std"
    assert data["candidates_evaluated"] >= len(data["frontier"]) >= 1
    assert data["warning"] is None
    for pt in data["frontier"]:
        assert pt["total_semesters"] == len(pt["semesters"])
        assert pt["total_semesters"] == len(pt["per_term_credits"])
        assert pt["total_scheduled_credits"] == sum(pt["per_term_credits"])
        assert pt["credit_imbalance"] == pytest.approx(pt["credit_std"])

    # Range balance metric
    rng = client.post(url, json={**body, "balance_metric": "range"})
    assert rng.status_code == 200
    assert rng.json()["balance_metric"] == "range"
    for pt in rng.json()["frontier"]:
        assert pt["credit_imbalance"] == pt["credit_range"]

    # Non-dominance check across returned API frontier
    frontier = data["frontier"]
    for i, a in enumerate(frontier):
        for j, b in enumerate(frontier):
            if i == j:
                continue
            no_worse = (
                a["total_semesters"] <= b["total_semesters"]
                and a["credit_imbalance"] <= b["credit_imbalance"]
                and a["preference_score"] >= b["preference_score"]
            )
            strict = (
                a["total_semesters"] < b["total_semesters"]
                or a["credit_imbalance"] < b["credit_imbalance"]
                or a["preference_score"] > b["preference_score"]
            )
            assert not (no_worse and strict)

    # Custom curriculum works cleanly
    custom = client.post(
        "/api/v1/curricula/custom/pareto",
        json={
            "custom_csv": "code,name,credits,prereqs\nA,Môn A,4,\nB,Môn B,2,A\nC,Môn C,3,\n",
            "max_courses": 2,
            "max_credits": 6,
            "preferences": {"C": 5},
        },
    )
    assert custom.status_code == 200
    assert len(custom.json()["frontier"]) >= 1

    # Invalid inputs -> 422 / 404
    assert client.post(url, json={"preferences": {"NONEXISTENT": 2}}).status_code == 422
    cycle = {"custom_csv": "code,name,credits,prereqs\nA,Môn A,3,B\nB,Môn B,3,A\n"}
    assert client.post("/api/v1/curricula/custom/pareto", json=cycle).status_code == 422
    assert client.post("/api/v1/curricula/nope/pareto", json={}).status_code == 404
