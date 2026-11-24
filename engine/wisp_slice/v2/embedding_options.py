"""Options a database is built with (3D), shared by the embedder, the project archive and the estimate.

`hide_names`: names of people and places are replaced by neutral words in the text the embedder reads (names.py); the
passages themselves are stored and shown as written. `clustering`: every passage is also embedded under the model's
clustering instruction, a second vector set used only to arrange the map and its regions. Stored as JSON in
`embedding_db.options` ('{}' for a database made before they existed); the second vectors are files beside the first.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from .util import err, loads

DEFAULT_OPTIONS = {"hide_names": False, "clustering": False}


def normalize_options(value: Any) -> dict:
    if value is None:
        return dict(DEFAULT_OPTIONS)
    if not isinstance(value, dict) or set(value) - set(DEFAULT_OPTIONS) or any(not isinstance(v, bool) for v in value.values()):
        raise err("invalid_request", 'options must be {"hide_names": true or false, "clustering": true or false}.', 422, field="options")
    return {**DEFAULT_OPTIONS, **value}


def db_options(row) -> dict:
    """The options a stored database has."""
    stored = loads(row["options"], {})
    return {k: bool(stored.get(k)) for k in DEFAULT_OPTIONS} if isinstance(stored, dict) else dict(DEFAULT_OPTIONS)


def cluster_file(directory: Path, batch: str) -> Path:
    """The clustering vectors of a batch: same rows as `<batch>.npy`, beside it."""
    return directory / f"{batch}.cluster.npy"
