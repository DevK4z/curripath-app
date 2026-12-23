"""The bridge the web page uses to run this API without a server."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# A separate process: the bridge replaces the thread pool for the whole interpreter.
SCRIPT = """
import asyncio, hashlib, json, sys
real = hashlib.pbkdf2_hmac
del hashlib.pbkdf2_hmac  # as in WebAssembly Python
from curripath_api import browser
assert browser._pbkdf2_hmac("sha256", b"pw", b"salt", 500) == real("sha256", b"pw", b"salt", 500)
db, data = sys.argv[1:]
def call(method, path, body=None, token=None, raw=None, ctype="application/json"):
    headers = [("Content-Type", ctype)] + ([("Authorization", "Bearer " + token)] if token else [])
    payload = raw if raw is not None else (json.dumps(body).encode() if body is not None else b"")
    return asyncio.run(browser.handle(method, path, headers, memoryview(payload)))
browser.start(db, data, "secret")
status, headers, out = call("GET", "/api/v1/curricula")
assert status == 200 and len(json.loads(out)) == 4, out
assert "curripath_api.pdf_export" not in sys.modules and "reportlab" not in sys.modules
status, _, out = call("POST", "/api/v1/curricula/vju_cse/schedule", {"algorithm": "list_heuristic"})
semesters = json.loads(out)["semesters"]
assert status == 200 and semesters
status, _, out = call("POST", "/api/v1/curricula/vju_cse/uncertainty", {"default_fail_prob": 0.1, "runs": 100})
unc = json.loads(out)
assert status == 200 and unc["expected_semesters"] > 8 and unc["p90_semesters"] >= unc["p50_semesters"] >= 8, out
status, _, out = call("POST", "/api/v1/auth/login", {"username": "student", "password": "student123"})
assert status == 200, out
token = json.loads(out)["access_token"]
assert call("POST", "/api/v1/auth/login", {"username": "student", "password": "wrong-one"})[0] == 401
assert call("POST", "/api/v1/plans", {"title": "A", "curriculum_id": "vju_cse", "semesters": semesters}, token)[0] == 201
browser.start(db, data, "secret")  # the page was reloaded: same database, same session
assert len(json.loads(call("GET", "/api/v1/plans", token=token)[2])) == 1
csv = "code,name,credits,prereqs\\nA,Môn A,3,B\\nB,Môn B,3,A\\n"
form = ('--x\\r\\nContent-Disposition: form-data; name="file"; filename="a.csv"\\r\\n\\r\\n' + csv + "\\r\\n--x--\\r\\n").encode()
status, _, out = call("POST", "/api/v1/curricula/validate", raw=form, ctype="multipart/form-data; boundary=x")
assert status == 200 and json.loads(out)["cycle"], out
status, headers, out = call("POST", "/api/v1/export/pdf", {"title": "Lộ trình", "curriculum_id": "vju_cse", "semesters": semesters})
assert status == 200 and headers["content-type"] == "application/pdf" and out.startswith(b"%PDF")
print("ok")
"""


def test_api_runs_without_server_threads_or_openssl(tmp_path: Path) -> None:
    env = {k: v for k, v in os.environ.items() if not k.startswith("CURRIPATH_")}
    res = subprocess.run(
        [sys.executable, "-c", SCRIPT, str(tmp_path / "b.db"), str(ROOT / "data")],
        capture_output=True,
        text=True,
        env=env,
    )
    assert res.returncode == 0, res.stderr
    assert res.stdout.strip() == "ok"


def test_old_plans_survive_the_new_column_and_builtin_data_is_refreshed(tmp_path: Path) -> None:
    import sqlite3

    from curripath_api.db import Database

    path = tmp_path / "old.db"
    with sqlite3.connect(path) as conn:
        conn.executescript(
            """
            CREATE TABLE plans (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, curriculum_id TEXT,
                passed_json TEXT, semesters_json TEXT, notes TEXT, created_at TEXT);
            INSERT INTO plans VALUES (1, 1, 'Cũ', 'vju_cse', '[]', '[["A"]]', '', '2026-12-12');
            CREATE TABLE curricula (id TEXT PRIMARY KEY, name TEXT, institution TEXT, csv_content TEXT,
                is_builtin INTEGER, created_at TEXT);
            INSERT INTO curricula VALUES ('vju_cse', 'cũ', '', 'code,name,credits', 1, '2026-12-12');
            """
        )
    conn.close()
    db = Database(path, ROOT / "data")
    assert db.list_plans(1)[0]["semesters"] == [["A"]]
    loaded = db.load_curriculum("vju_cse")
    assert loaded is not None and len(loaded[0].courses) > 40


def test_plan_keeps_its_settings_and_uploaded_curriculum(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient

    from curripath_api.main import create_app

    with TestClient(create_app(tmp_path / "p.db", ROOT / "data")) as client:
        login = client.post("/api/v1/auth/login", json={"username": "student", "password": "student123"})
        auth = {"Authorization": f"Bearer {login.json()['access_token']}"}
        body = {
            "title": "Riêng",
            "curriculum_id": "custom",
            "semesters": [["A"]],
            "start_term_parity": "even",
            "algorithm": "hu",
            "custom_csv": "code,name,credits\nA,Môn A,3\n",
            "custom_name": "CTĐT của tôi",
        }
        assert client.post("/api/v1/plans", json=body, headers=auth).status_code == 201
        plan = json.loads(client.get("/api/v1/plans", headers=auth).text)[0]
        for key, value in body.items():
            assert plan[key] == value
