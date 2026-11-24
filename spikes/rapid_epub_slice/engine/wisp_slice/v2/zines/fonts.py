"""PDF fonts for zines: Inter (OFL) instanced from the variable TTFs, else the licensed print font.

reportlab cannot embed a variable font directly (it would always draw the default weight), so each
weight is instanced in memory with fontTools (no download, nothing written) and registered as its own
TrueType face. If the Inter files or fontTools are unavailable the existing DejaVu Sans Mono print font
is used for every face and `Fonts.family` says so.
"""
from __future__ import annotations

import io
import os
import threading
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from ...errors import WispError

_LOCK = threading.Lock()
_CACHE: dict[str, "Fonts"] = {}

_ENGINE = Path(__file__).resolve().parents[3]
_DEJAVU = _ENGINE / "wisp_slice" / "resources" / "fonts" / "DejaVuSansMono.ttf"


def inter_dirs() -> list[Path]:
    out = []
    override = os.environ.get("SPECULATE_FONT_DIR")
    if override:
        out.append(Path(override))
    out.append(_ENGINE / "wisp_slice" / "resources" / "fonts" / "inter")
    return out


@dataclass(frozen=True)
class Fonts:
    family: str                  # "Inter" or "DejaVuSansMono"
    regular: str
    bold: str
    italic: str
    bolditalic: str
    note: str

    def face(self, bold: bool = False, italic: bool = False) -> str:
        return self.bolditalic if bold and italic else self.bold if bold else self.italic if italic else self.regular

    def font_object(self) -> Any:
        from reportlab.pdfbase import pdfmetrics
        return pdfmetrics.getFont(self.regular)

    def width(self, text: str, face: str, size: float) -> float:
        from reportlab.pdfbase import pdfmetrics
        return pdfmetrics.stringWidth(text, face, size)

    def unsupported(self, text: str) -> str | None:
        """First character that this print layout cannot faithfully draw (no .notdef boxes, no shaping)."""
        glyphs = self.font_object().face.charToGlyph
        for ch in text:
            if ch in "\n\r\t\f":     # never drawn: LF/CR break lines, tabs expand, a form feed is dropped
                continue
            if (ord(ch) not in glyphs or unicodedata.category(ch) in {"Cc", "Cf", "Mn", "Me"}
                    or unicodedata.bidirectional(ch) in {"R", "AL", "AN"}):
                return ch
        return None


def _instance(path: Path, wght: int) -> io.BytesIO:
    from fontTools.ttLib import TTFont
    from fontTools.varLib import instancer
    font = TTFont(str(path))
    axes = {a.axisTag: a for a in font["fvar"].axes}
    location = {"wght": float(wght)}
    if "opsz" in axes:
        location["opsz"] = 14.0
    static = instancer.instantiateVariableFont(font, location, inplace=False)
    buf = io.BytesIO()
    static.save(buf)
    buf.seek(0)
    return buf


def get_fonts() -> Fonts:
    with _LOCK:
        if "fonts" in _CACHE:
            return _CACHE["fonts"]
        from reportlab.pdfbase import pdfmetrics
        from reportlab.pdfbase.ttfonts import TTFont
        fonts: Fonts | None = None
        for folder in inter_dirs():
            upright, italic = folder / "Inter-Variable.ttf", folder / "Inter-Italic-Variable.ttf"
            if not upright.is_file():
                continue
            try:
                names = {}
                for key, path, weight in (("regular", upright, 400), ("bold", upright, 700),
                                          ("italic", italic if italic.is_file() else upright, 400),
                                          ("bolditalic", italic if italic.is_file() else upright, 700)):
                    name = f"SpkInter-{key}"
                    if name not in pdfmetrics.getRegisteredFontNames():
                        pdfmetrics.registerFont(TTFont(name, _instance(path, weight)))
                    names[key] = name
                fonts = Fonts("Inter", names["regular"], names["bold"], names["italic"], names["bolditalic"],
                              f"Inter (SIL OFL 1.1) instanced from {upright.name}")
                break
            except Exception:   # fontTools missing or a damaged file: fall back, do not fail the export
                fonts = None
        if fonts is None:
            if not _DEJAVU.is_file():
                raise WispError("zine_font_missing", "No print font is available for zine export.", status_code=503)
            name = "SpkDejaVuMono"
            if name not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont(name, str(_DEJAVU)))
            fonts = Fonts("DejaVuSansMono", name, name, name, name,
                          "DejaVu Sans Mono fallback (Inter was not found or could not be instanced)")
        _CACHE["fonts"] = fonts
        return fonts
