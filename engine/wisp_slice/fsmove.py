"""Moving a just-built folder (or file) into place on Windows.

A folder the engine has just written can be held open for a moment by something else on the machine: the search
indexer, an antivirus scan, a sync client. Windows then refuses to rename it with "Access is denied" (WinError 5) or
"in use" (WinError 32), although nothing is wrong and a moment later the rename succeeds. Restoring a backup,
publishing a zine and swapping the library folder all end with such a rename, so they go through `move_into_place`,
which waits and tries again for a few seconds before it gives up with the original error.

Only that transient refusal is retried. A destination that already exists (rename is exclusive) or any other error is
raised at once, and on systems other than Windows nothing is retried.
"""
from __future__ import annotations

import os
import time
from pathlib import Path

_WINDOWS = os.name == "nt"
_TRANSIENT = {5, 32}   # ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION
WAIT_SECONDS = 5.0


def _transient(exc: OSError) -> bool:
    return isinstance(exc, PermissionError) and getattr(exc, "winerror", None) in _TRANSIENT


def move_into_place(source: str | os.PathLike, destination: str | os.PathLike, *, replace: bool = False,
                    wait: float | None = None) -> None:
    """`os.rename` (or `os.replace` with replace=True), retried while Windows briefly holds the folder."""
    move = os.replace if replace else os.rename
    deadline = time.monotonic() + (WAIT_SECONDS if wait is None else wait)
    delay = 0.05
    while True:
        try:
            move(Path(source), Path(destination))
            return
        except OSError as exc:
            if not (_WINDOWS and _transient(exc)) or time.monotonic() >= deadline:
                raise
        time.sleep(delay)
        delay = min(delay * 2, 0.5)
