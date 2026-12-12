"""SQLite-backed store. Swap for the platform DB by keeping this interface."""
from __future__ import annotations

import sqlite3
import threading
from datetime import datetime, timezone
from typing import Optional

_SCHEMA = """
CREATE TABLE IF NOT EXISTS bim_markup (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, view_id TEXT NOT NULL,
  type TEXT NOT NULL, geometry TEXT NOT NULL, text TEXT, colour TEXT NOT NULL,
  author TEXT NOT NULL, timestamp TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0, resolved_by TEXT, resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_bim_markup_view ON bim_markup(view_id, timestamp);
"""


def _d(row: Optional[sqlite3.Row]) -> Optional[dict]:
    if row is None:
        return None
    out = dict(row)
    out["resolved"] = bool(out["resolved"])
    return out


class MarkupStore:
    def __init__(self, path: str = ":memory:"):
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._db.executescript(_SCHEMA)

    def get(self, markup_id: str) -> Optional[dict]:
        with self._lock:
            return _d(self._db.execute("SELECT * FROM bim_markup WHERE id=?", (markup_id,)).fetchone())

    def insert_if_absent(self, m: dict) -> tuple[dict, bool]:
        """Idempotent insert. Returns (row, created)."""
        with self._lock:
            cur = self._db.execute(
                "INSERT OR IGNORE INTO bim_markup (id,project_id,view_id,type,geometry,text,colour,author,timestamp)"
                " VALUES (:id,:project_id,:view_id,:type,:geometry,:text,:colour,:author,:timestamp)", m)
            self._db.commit()
            row = self._db.execute("SELECT * FROM bim_markup WHERE id=?", (m["id"],)).fetchone()
            return _d(row), cur.rowcount == 1

    def list_for_view(self, view_id: str) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT * FROM bim_markup WHERE view_id=? ORDER BY timestamp, id", (view_id,)).fetchall()
        return [_d(r) for r in rows]

    def resolve(self, markup_id: str, user: str) -> tuple[Optional[dict], bool]:
        """Returns (row, changed). changed=False if missing or already resolved."""
        with self._lock:
            cur = self._db.execute(
                "UPDATE bim_markup SET resolved=1, resolved_by=?, resolved_at=? WHERE id=? AND resolved=0",
                (user, datetime.now(timezone.utc).isoformat(), markup_id))
            self._db.commit()
            row = self._db.execute("SELECT * FROM bim_markup WHERE id=?", (markup_id,)).fetchone()
        return _d(row), cur.rowcount == 1

    def delete(self, markup_id: str) -> Optional[dict]:
        with self._lock:
            row = self._db.execute("SELECT * FROM bim_markup WHERE id=?", (markup_id,)).fetchone()
            if row is None:
                return None
            self._db.execute("DELETE FROM bim_markup WHERE id=?", (markup_id,))
            self._db.commit()
        return _d(row)
