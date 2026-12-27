"""Record the API's answers for the built-in curricula into catalog.json, which the page shows at once.

The browser version needs a few seconds to start Python; this file lets it open before that.
Run from the repository root after changing data/ or the API: .venv/bin/python frontend/scripts/make_catalog.py
``api/tests/test_catalog.py`` fails when the file is out of date.
"""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from curripath_api.main import create_app

TARGET = Path(__file__).resolve().parents[1] / "src" / "curripath" / "engine" / "catalog.json"


def build() -> dict[str, Any]:
    with tempfile.TemporaryDirectory() as tmp:
        client = TestClient(create_app(db_path=Path(tmp) / "catalog.db"))
        summaries = client.get("/api/v1/curricula").json()
        curricula = {}
        for summary in summaries:
            url = f"/api/v1/curricula/{summary['id']}"
            curricula[summary["id"]] = {
                "detail": client.get(url).json(),
                "hasse": client.post(f"{url}/hasse", json={"passed": []}).json(),
            }
    return {"summaries": summaries, "curricula": curricula}


if __name__ == "__main__":
    TARGET.write_text(json.dumps(build(), ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
