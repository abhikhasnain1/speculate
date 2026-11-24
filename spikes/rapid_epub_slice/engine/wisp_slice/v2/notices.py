"""Licence notices for Settings -> About.

The packaged app carries ``resources/notices.json`` (format in packaging/windows/generate_notices.py). The renderer cannot
read that folder, so the engine, which sits at ``<install>/engine/wisp-engine.exe``, serves it. ``SPECULATE_NOTICES_FILE``
overrides the location (tests, odd layouts). Without a file (source runs) ``available`` is false and the app shows its
built-in list.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

from .util import not_found

MAX_BYTES = 64 * 1024 * 1024
_cache: dict[str, Any] = {"key": None, "data": None}


def notices_path() -> Path | None:
    override = os.environ.get("SPECULATE_NOTICES_FILE")
    if override:
        return Path(override)
    if getattr(sys, "frozen", False):
        candidate = Path(sys.executable).resolve().parent.parent / "resources" / "notices.json"
        return candidate
    return None


def _load() -> dict | None:
    path = notices_path()
    if path is None or not path.is_file():
        return None
    stat = path.stat()
    if stat.st_size > MAX_BYTES:
        return None
    key = (str(path), stat.st_mtime_ns, stat.st_size)
    if _cache["key"] == key:
        return _cache["data"]
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or not isinstance(data.get("components"), list):
        return None
    _cache.update(key=key, data=data)
    return data


def list_notices() -> dict:
    data = _load()
    if data is None:
        return {"available": False, "components": []}
    texts = data.get("texts") if isinstance(data.get("texts"), dict) else {}
    components = [{"name": str(c.get("name", "")), "version": str(c.get("version") or ""), "license": str(c.get("license") or ""),
                   "ecosystem": str(c.get("ecosystem") or ""), "url": str(c.get("url") or ""),
                   "text_id": c.get("text_id") if c.get("text_id") in texts else None}
                  for c in data["components"] if isinstance(c, dict)]
    return {"available": True, "product": data.get("product", "Speculate"), "build_id": data.get("build_id"),
            "generated_at": data.get("generated_at"), "components": components}


def notice_text(text_id: str) -> dict:
    data = _load()
    texts = (data or {}).get("texts")
    if not isinstance(texts, dict) or text_id not in texts:
        raise not_found("notice", text_id)
    return {"id": text_id, "text": str(texts[text_id])}
