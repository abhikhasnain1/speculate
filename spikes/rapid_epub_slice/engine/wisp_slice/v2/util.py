"""Small shared helpers: ids, timestamps, JSON columns, validation."""
from __future__ import annotations

import hashlib
import json
import math
import secrets
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..errors import WispError

_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def new_id(prefix: str) -> str:
    """Prefixed ULID-style id: 48-bit millisecond time + 80 random bits, Crockford base32."""
    value = (int(time.time() * 1000) << 80) | secrets.randbits(80)
    chars = []
    for _ in range(26):
        chars.append(_CROCKFORD[value & 31])
        value >>= 5
    return f"{prefix}_{''.join(reversed(chars))}"


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def loads(value: str | None, default: Any = None) -> Any:
    if value is None:
        return default
    return json.loads(value)


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def err(code: str, message: str, status: int = 400, **context: Any) -> WispError:
    return WispError(code, message, status_code=status, context=context or None)


def not_found(kind: str, identifier: str) -> WispError:
    return err(f"{kind}_not_found", f"No such {kind.replace('_', ' ')}.", 404, id=identifier)


def clean_name(value: Any, field: str = "name", *, maximum: int = 200, required: bool = True) -> str:
    if value is None and not required:
        return ""
    if not isinstance(value, str) or (required and not value.strip()) or len(value) > maximum:
        raise err("invalid_request", f"{field} must be text of 1–{maximum} characters.", 422, field=field)
    return value.strip()


def clean_description(value: Any, field: str = "description") -> str:
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > 20_000:
        raise err("invalid_request", f"{field} must be text of up to 20,000 characters.", 422, field=field)
    return value


def clean_tags(value: Any) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > 100 or any(not isinstance(t, str) or len(t) > 100 for t in value):
        raise err("invalid_request", "tags must be a list of up to 100 short strings.", 422, field="tags")
    seen: list[str] = []
    for tag in value:
        tag = " ".join(tag.split())
        if tag and tag.casefold() not in {t.casefold() for t in seen}:
            seen.append(tag)
    return seen


def clean_authors(value: Any) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > 100 or any(not isinstance(t, str) or len(t) > 500 for t in value):
        raise err("invalid_request", "authors must be a list of up to 100 strings.", 422, field="authors")
    return [a.strip() for a in value if a.strip()]


def clean_metadata(value: Any) -> dict[str, str]:
    if value is None:
        return {}
    if (not isinstance(value, dict) or len(value) > 200
            or any(not isinstance(k, str) or not isinstance(v, str) or len(k) > 200 or len(v) > 5000 for k, v in value.items())):
        raise err("invalid_request", "metadata must be an object of string values.", 422, field="metadata")
    return dict(value)


def clean_int(value: Any, field: str, lo: int, hi: int) -> int:
    if type(value) is not int or not lo <= value <= hi:
        raise err("invalid_request", f"{field} must be an integer from {lo} to {hi}.", 422, field=field)
    return value


def clean_number(value: Any, field: str) -> float:
    if type(value) not in (int, float) or not math.isfinite(float(value)):
        raise err("invalid_request", f"{field} must be a finite number.", 422, field=field)
    return float(value)


def require_object(payload: Any) -> dict:
    if not isinstance(payload, dict):
        raise err("invalid_request", "The request body must be a JSON object.", 422)
    return payload


def reject_unknown(payload: dict, allowed: set[str]) -> None:
    extra = sorted(set(payload) - allowed)
    if extra:
        raise err("invalid_request", "The request contains unsupported fields.", 422, fields=extra)
