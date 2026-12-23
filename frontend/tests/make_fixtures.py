"""Record real API answers for two small curricula into fixtures.json, which the UI tests replay.

Run from the repository root after changing the API: .venv/bin/python frontend/tests/make_fixtures.py
"""

from __future__ import annotations

import json
import re
import tempfile
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from curripath_api.main import create_app

HEADER = "code,name,credits,prereqs,coreqs,parity,elective_group,elective_required,elective_credits,skills,recommended_term\n"
MINI_A = HEADER + """\
MATH1,Giải tích,4,,,any,,,,math,1
PROG1,Nhập môn lập trình,4,,,any,,,,programming,1
DISC1,Toán rời rạc,4,MATH1,,any,,,,math,2
ALGO1,Cấu trúc dữ liệu và giải thuật,4,PROG1,,any,,,,algorithms,2
STAT1,Xác suất thống kê,3,MATH1,,any,,,,statistics,2
DBMS1,Cơ sở dữ liệu,3,PROG1,,any,,,,sql,3
MLEA1,Học máy,3,ALGO1;STAT1,,any,CHON,,5,ml;deep_learning,3
NLPR1,Xử lý ngôn ngữ tự nhiên,3,ALGO1,,any,CHON,,5,nlp,3
VISI1,Thị giác máy tính,3,ALGO1,,any,CHON,,5,computer_vision,3
KYNA1,Kỹ năng mềm,2,,,any,CHON,,5,communication,3
THES1,Khóa luận tốt nghiệp,10,DISC1;ALGO1,,any,,,,research,4
"""
MINI_B = HEADER + """\
CHEM1,Hóa học đại cương,3,,,any,,,,chemistry,1
CHEM2,Hóa học hữu cơ,3,CHEM1,,any,,,,chemistry,2
"""
CYCLE = "code,name,credits,prereqs\nA1,Môn A,3,B1\nB1,Môn B,3,A1\n"
CONFIG = {"max_courses": 6, "max_credits": 22, "start_term_parity": "odd", "use_parity": True, "use_coreqs": True}


def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        client = TestClient(create_app(db_path=Path(tmp) / "fixtures.db"))

        def post(path: str, **kwargs: Any) -> Any:
            res = client.post(f"/api/v1{path}", **kwargs)
            assert res.is_success, (path, res.text)
            return res.json()

        logins = {
            name: post("/auth/login", json={"username": name, "password": f"{name}123"}) for name in ("student", "staff")
        }
        staff = {"Authorization": f"Bearer {logins['staff']['access_token']}"}
        for login in logins.values():
            login["access_token"] = f"token-of-{login['user']['username']}"

        ids: dict[str, str] = {}
        summaries = []
        for cid, name, csv in (("mini_a", "Chương trình A", MINI_A), ("mini_b", "Chương trình B", MINI_B)):
            created = post(
                "/curricula",
                files={"file": ("mini.csv", csv.encode(), "text/csv")},
                data={"name": name, "institution": "Trường thử nghiệm"},
                headers=staff,
            )
            ids[cid] = created["id"]
            summaries.append({**created, "id": cid})

        def of(cid: str, action: str, body: dict[str, Any]) -> Any:
            return post(f"/curricula/{ids[cid]}/{action}", json=body)

        schedule = of("mini_a", "schedule", {**CONFIG, "algorithm": "list_heuristic", "passed": []})
        semesters = schedule["semesters"]
        failed = ["ALGO1"]
        fixtures = {
            "logins": logins,
            "summaries": summaries,
            "details": {
                cid: {**client.get(f"/api/v1/curricula/{real}").json(), "id": cid} for cid, real in ids.items()
            },
            "hasse": {cid: of(cid, "hasse", {"passed": []}) for cid in ids},
            "hasseAfterProg1": of("mini_a", "hasse", {"passed": ["PROG1"]}),
            "cycleUpload": post("/curricula/validate", files={"file": ("vong.csv", CYCLE.encode(), "text/csv")}),
            "schedule": schedule,
            "pareto": of("mini_a", "pareto", {**CONFIG, "passed": []}),
            "electives": of(
                "mini_a", "electives", {"target_skills": ["deep_learning", "nlp", "computer_vision", "ml"], "passed": []}
            ),
            "impact": of("mini_a", "impact", {**CONFIG, "baseline_semesters": semesters, "failed_courses": failed}),
            "uncertainty": of(
                "mini_a",
                "uncertainty",
                {**CONFIG, "courses": [c for sem in semesters for c in sem], "fail_probs": {"ALGO1": 0.3}, "default_fail_prob": 0.05},
            ),
        }
    # Running times differ from one run to the next; a fixed value keeps the file stable.
    text = re.sub(r'("runtime_ms": )[\d.e+-]+', r"\g<1>1.0", json.dumps(fixtures, ensure_ascii=False, indent=1))
    (Path(__file__).parent / "fixtures.json").write_text(text + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
