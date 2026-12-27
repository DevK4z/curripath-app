"""The page opens with a recorded catalogue; it must say exactly what the API says."""

from __future__ import annotations

import json
import runpy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_recorded_catalogue_matches_the_api() -> None:
    script = runpy.run_path(str(ROOT / "frontend" / "scripts" / "make_catalog.py"))
    recorded = json.loads(script["TARGET"].read_text(encoding="utf-8"))
    assert recorded == script["build"](), "Hãy chạy lại frontend/scripts/make_catalog.py"
