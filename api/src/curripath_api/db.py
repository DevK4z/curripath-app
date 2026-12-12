from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from curripath_core import Curriculum, load_curriculum_csv

BUILTIN_CURRICULA: list[tuple[str, str, str, str]] = [
    ("vju_cse", "vju_cse.csv", "Khoa học và Kỹ thuật máy tính (BCSE)", "Trường ĐH Việt Nhật – ĐHQGHN"),
    ("vju_emjm", "vju_emjm.csv", "Cơ điện tử thông minh (MJM) – hướng Hệ thống cơ điện tử", "Trường ĐH Việt Nhật – ĐHQGHN"),
    ("uet_cs", "uet_cs.csv", "Khoa học máy tính (CS)", "Trường ĐH Công nghệ – ĐHQGHN"),
    ("hust_it1", "hust_it1.csv", "Khoa học máy tính (IT1) – K70", "Trường CNTT&TT – ĐHBK Hà Nội"),
]


def _default_data_dir() -> Path:
    env_dir = os.environ.get("CURRIPATH_DATA_DIR")
    if env_dir:
        return Path(env_dir)
    # api/src/curripath_api/db.py -> repo root / data
    return Path(__file__).resolve().parents[3] / "data"


def hash_password(password: str, salt: bytes | None = None) -> str:
    actual_salt = salt if salt is not None else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), actual_salt, 120_000)
    return f"{actual_salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    parts = stored.split("$")
    if len(parts) != 2:
        return False
    try:
        salt = bytes.fromhex(parts[0])
        expected = bytes.fromhex(parts[1])
    except ValueError:
        return False
    actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return hmac.compare_digest(actual, expected)


class Database:
    def __init__(self, db_path: Path, data_dir: Path | None = None) -> None:
        self.db_path = db_path
        self.data_dir = data_dir or _default_data_dir()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()
        self._seed_defaults()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL CHECK(role IN ('student', 'staff')),
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS curricula (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    institution TEXT NOT NULL,
                    csv_content TEXT NOT NULL,
                    is_builtin INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS plans (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id INTEGER NOT NULL,
                    title TEXT NOT NULL,
                    curriculum_id TEXT NOT NULL,
                    passed_json TEXT NOT NULL,
                    semesters_json TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    FOREIGN KEY(user_id) REFERENCES users(id)
                );
                """
            )
            # Databases created before plans kept their settings.
            columns = {str(r["name"]) for r in conn.execute("PRAGMA table_info(plans)")}
            if "extra_json" not in columns:
                conn.execute("ALTER TABLE plans ADD COLUMN extra_json TEXT NOT NULL DEFAULT '{}'")

    def _seed_defaults(self) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            for username, pwd, role in [
                ("student", "student123", "student"),
                ("staff", "staff123", "staff"),
            ]:
                exists = conn.execute(
                    "SELECT id FROM users WHERE username = ?", (username,)
                ).fetchone()
                if exists is None:
                    conn.execute(
                        "INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, ?)",
                        (username, hash_password(pwd), role, now),
                    )

            for cid, filename, name, institution in BUILTIN_CURRICULA:
                path = self.data_dir / filename
                if path.exists():
                    csv_text = path.read_text(encoding="utf-8")
                    # Upsert, so corrections to the shipped data reach existing databases.
                    conn.execute(
                        """
                        INSERT INTO curricula(id, name, institution, csv_content, is_builtin, created_at)
                        VALUES (?, ?, ?, ?, 1, ?)
                        ON CONFLICT(id) DO UPDATE SET name = excluded.name,
                            institution = excluded.institution, csv_content = excluded.csv_content
                        """,
                        (cid, name, institution, csv_text, now),
                    )

    # --- Users ---
    def create_user(self, username: str, password: str, role: str = "student") -> dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            cur = conn.execute(
                "INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, ?)",
                (username, hash_password(password), role, now),
            )
            uid = int(cur.lastrowid or 0)
        return {"id": uid, "username": username, "role": role}

    def get_user_by_username(self, username: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, username, password_hash, role FROM users WHERE username = ?",
                (username,),
            ).fetchone()
        return dict(row) if row is not None else None

    def get_user_by_id(self, user_id: int) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, username, role FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
        return dict(row) if row is not None else None

    # --- Curricula ---
    def list_curricula(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT id, name, institution, csv_content, is_builtin FROM curricula ORDER BY is_builtin DESC, created_at DESC"
            ).fetchall()
        return [dict(r) for r in rows]

    def get_curriculum_row(self, curriculum_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, name, institution, csv_content, is_builtin FROM curricula WHERE id = ?",
                (curriculum_id,),
            ).fetchone()
        return dict(row) if row is not None else None

    def load_curriculum(self, curriculum_id: str) -> tuple[Curriculum, dict[str, Any]] | None:
        row = self.get_curriculum_row(curriculum_id)
        if row is None:
            return None
        cur = load_curriculum_csv(
            str(row["csv_content"]),
            name=str(row["name"]),
            institution=str(row["institution"]),
        )
        return cur, row

    def save_curriculum(
        self, curriculum_id: str, name: str, institution: str, csv_content: str
    ) -> dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO curricula(id, name, institution, csv_content, is_builtin, created_at)
                VALUES (?, ?, ?, ?, 0, ?)
                """,
                (curriculum_id, name, institution, csv_content, now),
            )
        return {
            "id": curriculum_id,
            "name": name,
            "institution": institution,
            "csv_content": csv_content,
            "is_builtin": 0,
        }

    def delete_curriculum(self, curriculum_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM curricula WHERE id = ?", (curriculum_id,))
            return cur.rowcount > 0

    # --- Plans ---
    def create_plan(
        self,
        user_id: int,
        title: str,
        curriculum_id: str,
        passed_courses: list[str],
        semesters: list[list[str]],
        notes: str,
        extra: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO plans(user_id, title, curriculum_id, passed_json, semesters_json, notes, created_at, extra_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    user_id,
                    title,
                    curriculum_id,
                    json.dumps(passed_courses, ensure_ascii=False),
                    json.dumps(semesters, ensure_ascii=False),
                    notes,
                    now,
                    json.dumps(extra or {}, ensure_ascii=False),
                ),
            )
            plan_id = int(cur.lastrowid or 0)
        return {
            **(extra or {}),
            "id": plan_id,
            "title": title,
            "curriculum_id": curriculum_id,
            "passed_courses": passed_courses,
            "semesters": semesters,
            "notes": notes,
            "created_at": now,
        }

    def list_plans(self, user_id: int) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT id, title, curriculum_id, passed_json, semesters_json, notes, created_at, extra_json
                FROM plans WHERE user_id = ? ORDER BY id DESC
                """,
                (user_id,),
            ).fetchall()
        results: list[dict[str, Any]] = []
        for r in rows:
            results.append(
                {
                    **json.loads(str(r["extra_json"])),
                    "id": int(r["id"]),
                    "title": str(r["title"]),
                    "curriculum_id": str(r["curriculum_id"]),
                    "passed_courses": json.loads(str(r["passed_json"])),
                    "semesters": json.loads(str(r["semesters_json"])),
                    "notes": str(r["notes"]),
                    "created_at": str(r["created_at"]),
                }
            )
        return results

    def delete_plan(self, user_id: int, plan_id: int) -> bool:
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM plans WHERE id = ? AND user_id = ?", (plan_id, user_id)
            )
            return cur.rowcount > 0
