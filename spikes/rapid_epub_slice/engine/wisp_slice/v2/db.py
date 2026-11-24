"""SQLite access: one writer connection under a lock, WAL, forward-only migrations."""
from __future__ import annotations

import os
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from ..errors import WispError
from ..runtime_security import DataRootLock
from .migrations import LATEST_VERSION, migrate


def default_root() -> Path:
    override = os.environ.get("SPECULATE_DATA_ROOT")
    if override:
        return Path(override)
    base = os.environ.get("LOCALAPPDATA")
    if base:
        return Path(base) / "Speculate" / "data-v2"
    return Path.home() / ".local" / "share" / "Speculate" / "data-v2"


class Database:
    SUBDIRS = ("vectors", "projections", "assets", "exports", "trash")

    def __init__(self, root: Path) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self._lock_file = DataRootLock(self.root).acquire()
        try:
            for name in self.SUBDIRS:
                (self.root / name).mkdir(exist_ok=True)
            self.path = self.root / "speculate.sqlite"
            self.conn = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None, timeout=30)
            self.conn.row_factory = sqlite3.Row
            self.conn.execute("PRAGMA journal_mode=WAL")
            self.conn.execute("PRAGMA foreign_keys=ON")
            self.conn.execute("PRAGMA synchronous=NORMAL")
            self._rlock = threading.RLock()
            self._depth = 0
            migrate(self.conn)
        except BaseException:
            self._lock_file.close()
            raise

    @property
    def schema_version(self) -> int:
        return int(self.one("SELECT MAX(version) AS v FROM schema_version")["v"])

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        with self._rlock:
            if self._depth:
                self._depth += 1
                try:
                    yield self.conn
                finally:
                    self._depth -= 1
                return
            self.conn.execute("BEGIN IMMEDIATE")
            self._depth = 1
            try:
                yield self.conn
            except BaseException:
                self._depth = 0
                self.conn.execute("ROLLBACK")
                raise
            self._depth = 0
            self.conn.execute("COMMIT")

    def all(self, sql: str, params: tuple | list = ()) -> list[sqlite3.Row]:
        with self._rlock:
            return self.conn.execute(sql, params).fetchall()

    def one(self, sql: str, params: tuple | list = ()) -> sqlite3.Row | None:
        with self._rlock:
            return self.conn.execute(sql, params).fetchone()

    def run(self, sql: str, params: tuple | list = ()) -> sqlite3.Cursor:
        with self._rlock:
            try:
                return self.conn.execute(sql, params)
            except sqlite3.IntegrityError as exc:
                raise WispError("integrity_violation", "The change violates a stored invariant.", status_code=409,
                                context={"detail": str(exc)}) from exc

    def many(self, sql: str, rows: list[tuple]) -> None:
        with self._rlock:
            self.conn.executemany(sql, rows)

    def close(self) -> None:
        with self._rlock:
            try:
                self.conn.close()
            finally:
                self._lock_file.close()


__all__ = ["Database", "default_root", "LATEST_VERSION"]
