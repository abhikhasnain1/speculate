"""Zine images: a local PNG/JPEG copied into <data root>/assets/<sha256>.<ext> after type and size checks.

WebP and GIF files are accepted too: the first frame is converted to PNG on the way in, so the stored asset is always
PNG or JPEG and nothing downstream has to know about the other formats.
"""
from __future__ import annotations

import hashlib
import io
import os
import tempfile
from pathlib import Path
from typing import Any

from ..util import err, sha256_file

MAX_BYTES = 25 * 1024 * 1024
MAX_SIDE = 12_000
MAX_PIXELS = 60_000_000
SIGNATURES = {"png": b"\x89PNG\r\n\x1a\n", "jpg": b"\xff\xd8\xff"}
CONVERTED = {"webp", "gif"}  # stored as PNG (first frame)
KINDS = {("png", "png"), ("jpeg", "jpg"), ("webp", "webp"), ("gif", "gif")}


def _sniff(head: bytes) -> str | None:
    for ext, sig in SIGNATURES.items():
        if head.startswith(sig):
            return ext
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    return None


def _first_frame_png(path: Path) -> bytes:
    """The first frame of a WebP or GIF as PNG bytes, keeping transparency."""
    from PIL import Image
    with Image.open(path) as image:
        image.seek(0)
        alpha = image.mode in {"RGBA", "LA", "PA"} or "transparency" in image.info
        frame = image.convert("RGBA" if alpha else "RGB")
        out = io.BytesIO()
        frame.save(out, format="PNG")
        return out.getvalue()


def import_asset(path_value: Any, assets_dir: Path) -> dict:
    if not isinstance(path_value, str) or not path_value.strip():
        raise err("invalid_request", "path must be the local path of a PNG, JPEG, WebP or GIF image.", 422, field="path")
    path = Path(path_value)
    if not path.is_absolute():
        raise err("invalid_request", "path must be absolute.", 422, field="path")
    if not path.is_file():
        raise err("asset_unreadable", "That image file does not exist.", 422, path=str(path))
    size = path.stat().st_size
    if size == 0 or size > MAX_BYTES:
        raise err("asset_too_large", f"Images must be 1 byte to {MAX_BYTES // (1024 * 1024)} MB.", 422, bytes=size)
    with path.open("rb") as stream:
        head = stream.read(12)
    ext = _sniff(head)
    if ext is None:
        raise err("asset_unsupported_type", "Only PNG, JPEG, WebP and GIF images can be placed in a zine.", 422, path=str(path))
    from PIL import Image
    try:
        with Image.open(path) as image:
            image.verify()
        with Image.open(path) as image:
            width, height = image.size
            fmt = (image.format or "").lower()
    except Exception as exc:
        raise err("asset_corrupt", "That image could not be decoded.", 422, path=str(path)) from exc
    if (fmt, ext) not in KINDS:
        raise err("asset_unsupported_type", "The file content does not match a PNG, JPEG, WebP or GIF image.", 422)
    if width < 1 or height < 1 or max(width, height) > MAX_SIDE or width * height > MAX_PIXELS:
        raise err("asset_too_large", f"Images may be at most {MAX_SIDE} px on a side and {MAX_PIXELS // 1_000_000} megapixels.",
                  422, width=width, height=height)
    if ext in CONVERTED:
        try:
            data = _first_frame_png(path)
        except Exception as exc:
            raise err("asset_corrupt", "That image could not be decoded.", 422, path=str(path)) from exc
        digest = hashlib.sha256(data).hexdigest()
        ext, size = "png", len(data)
        dest = assets_dir / f"{digest}.png"
        if not dest.exists():
            assets_dir.mkdir(parents=True, exist_ok=True)
            fd, temp = tempfile.mkstemp(prefix=".asset-", dir=assets_dir)
            try:
                with os.fdopen(fd, "wb") as out:
                    out.write(data)
                os.replace(temp, dest)
            except BaseException:
                try:
                    os.unlink(temp)
                except OSError:
                    pass
                raise
        return {"sha256": digest, "ext": ext, "bytes": size, "width": width, "height": height, "path": str(dest)}
    digest = sha256_file(path)
    dest = assets_dir / f"{digest}.{ext}"
    if not dest.exists():
        assets_dir.mkdir(parents=True, exist_ok=True)
        fd, temp = tempfile.mkstemp(prefix=".asset-", dir=assets_dir)
        try:
            with os.fdopen(fd, "wb") as out, path.open("rb") as src:
                for block in iter(lambda: src.read(1024 * 1024), b""):
                    out.write(block)
            os.replace(temp, dest)
        except BaseException:
            try:
                os.unlink(temp)
            except OSError:
                pass
            raise
    return {"sha256": digest, "ext": ext, "bytes": size, "width": width, "height": height, "path": str(dest)}
