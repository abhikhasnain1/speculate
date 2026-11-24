"""The frozen worker accepts only the build identity embedded while freezing."""
from __future__ import annotations

import json
from pathlib import Path
import re
import sys

from .errors import WispError


def verified_build_id(requested: str) -> str:
    if not getattr(sys, "frozen", False):
        return requested
    try:
        path = Path(sys._MEIPASS) / "wisp-engine-build.json"
        if path.stat().st_size > 16_384:
            raise ValueError("receipt too large")
        receipt = json.loads(path.read_text(encoding="utf-8"))
        if (receipt.get("format_version") != 1 or receipt.get("build_id") != requested
                or not all(isinstance(receipt.get(key), str) and re.fullmatch(r"[a-f0-9]{64}", receipt[key])
                           for key in ("source_sha256", "environment_sha256"))):
            raise ValueError("receipt mismatch")
        return receipt["build_id"]
    except (OSError, ValueError, TypeError, AttributeError) as exc:
        raise WispError("engine_build_mismatch", "The bundled engine belongs to a different or incomplete build. Reinstall the complete Wisp folder.", status_code=409) from exc
