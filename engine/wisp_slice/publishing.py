"""Bounded deterministic print publishing over pinned, immutable poem snapshots.

No renderer reads a user's current draft or silently resolves a newer revision.
The print layout never wraps or shrinks lines; only explicit line breaks paginate.
"""
from __future__ import annotations

import hashlib
import io
import json
import math
import os
import platform
import re
import shutil
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Any

from .fsmove import move_into_place
from .errors import WispError
from .research_figures import MAX_FIGURES, draw_figure, figure_pages, validate_figure
from .workspace import (
    WorkspaceStore, _decode_json, _encode_json, _utc_now, _validate_name,
    _require_expected_revision, _validate_positive_revision,
)
from .trash import assert_not_trashed, get_trash_entry, mark_restored, mark_trashed, trash_revision

PAGE_SIZES = {"A5": (148 * 72 / 25.4, 210 * 72 / 25.4),
              "A6": (105 * 72 / 25.4, 148 * 72 / 25.4),
              "HALF_LETTER": (396.0, 612.0)}
LEGACY_TEMPLATE_VERSION = "wisp-signal-print-v1"
TEMPLATE_VERSION = "wisp-signal-print-v2"
RESEARCH_TEMPLATE_VERSION = "wisp-signal-research-v3"
STUDIO_TEMPLATE_VERSION = "wisp-publishing-studio-v4"
# Match Godot's saved interaction colors, not a new diff or reading-order cycle.
HIGHLIGHT_COLORS = {
    "black": {"background": "#050505", "foreground": "#bfc9d8"},
    "orange": {"background": "#e55715", "foreground": "#050505"},
}
MAX_ZINE_POEMS = 50
MAX_ZINE_PAGES = 400
_ZINE_ID = re.compile(r"^zine-[0-9a-f]{32}$")
_FONT_LOCK = threading.Lock()
_RENDER_LOCK = threading.Lock()
_FONT_NAME = "WispDejaVuSansMono"


class PublicationStore:
    def __init__(self, workspace: WorkspaceStore) -> None:
        self.workspace = workspace
        self.root = workspace.root / "publications"

    def _ensure_schema(self) -> None:
        with self.workspace._write_connection() as connection:
            connection.execute("""CREATE TABLE IF NOT EXISTS zine_definitions (
                id TEXT PRIMARY KEY, definition_json TEXT NOT NULL,
                definition_sha256 TEXT NOT NULL, created_at TEXT NOT NULL)""")
            connection.execute("""CREATE TABLE IF NOT EXISTS zine_exports (
                zine_id TEXT PRIMARY KEY REFERENCES zine_definitions(id),
                manifest_json TEXT NOT NULL, manifest_sha256 TEXT NOT NULL)""")
            for table in ("zine_definitions", "zine_exports"):
                for action in ("UPDATE", "DELETE"):
                    connection.execute(f"""CREATE TRIGGER IF NOT EXISTS {table}_no_{action.lower()}
                        BEFORE {action} ON {table}
                        BEGIN SELECT RAISE(ABORT, 'publication records are immutable'); END""")

    def create(self, *, title: str, page_size: str, poems: list[dict[str, Any]],
               figures: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        title = _validate_name(title)
        if not isinstance(page_size, str) or page_size not in PAGE_SIZES:
            raise WispError("invalid_zine_size", "Choose A5, A6, or HALF_LETTER.")
        if not isinstance(poems, list) or not 1 <= len(poems) <= MAX_ZINE_POEMS:
            raise WispError("invalid_zine_poems", "Choose between 1 and 50 pinned poem revisions.")
        if figures is not None and (not isinstance(figures, list) or len(figures) > MAX_FIGURES):
            raise WispError("invalid_zine_figures", "Choose at most eight pinned research figures.")
        frozen_figures = [validate_figure(figure) for figure in (figures or [])]
        snapshots = []
        for pin in poems:
            if not isinstance(pin, dict) or set(pin) != {"poem_id", "revision"}:
                raise WispError("invalid_zine_poems", "Every poem must specify its exact ID and revision.")
            snapshots.append(self.workspace.get_poem_revision(pin["poem_id"], pin["revision"]))
        definition = {"version": 1, "title": title, "page_size": page_size,
                      "template": TEMPLATE_VERSION, "poems": snapshots}
        if frozen_figures:
            definition.update(version=2, template=RESEARCH_TEMPLATE_VERSION, figures=frozen_figures)
        encoded, checksum = _encode_json(definition, expected=dict, label="zine definition")
        self._ensure_schema()
        identifier = f"zine-{uuid.uuid4().hex}"
        with self.workspace._write_connection() as connection:
            for pin in poems:
                assert_not_trashed(connection, "poem", pin["poem_id"])
            connection.execute("INSERT INTO zine_definitions VALUES (?, ?, ?, ?)",
                               (identifier, encoded, checksum, _utc_now()))
        return self.get(identifier)

    def list(self) -> list[dict[str, Any]]:
        self._ensure_schema()
        with self.workspace._read_connection() as connection:
            rows = connection.execute(
                "SELECT * FROM zine_definitions z WHERE NOT EXISTS "
                "(SELECT 1 FROM trash_items ti WHERE ti.kind='zine' AND ti.entity_id=z.id AND ti.state!='restored') "
                "ORDER BY created_at DESC, id DESC LIMIT 500"
            ).fetchall()
            return [self._lifecycle(connection, self._record(row, include_poems=False)) for row in rows]

    def get(self, zine_id: str) -> dict[str, Any]:
        _validate_zine_id(zine_id)
        self._ensure_schema()
        with self.workspace._read_connection() as connection:
            row = connection.execute("SELECT * FROM zine_definitions WHERE id = ?", (zine_id,)).fetchone()
            if row is None:
                raise WispError("zine_not_found", "The requested zine does not exist.", status_code=404)
            record = self._record(row)
            export = connection.execute("SELECT * FROM zine_exports WHERE zine_id = ?", (zine_id,)).fetchone()
            record["export"] = self._export_record(export) if export else None
            return self._lifecycle(connection, record)

    @staticmethod
    def _lifecycle(connection: Any, record: dict[str, Any]) -> dict[str, Any]:
        record["revision"] = 1  # Definitions remain immutable; lifecycle has its own revision.
        record["trash_revision"] = trash_revision(connection, "zine", record["zine_id"])
        record["trashed"] = get_trash_entry(connection, "zine", record["zine_id"]) is not None
        return record

    def trash_zine(
        self, zine_id: str, *, expected_revision: int = 1, expected_trash_revision: int,
    ) -> dict[str, Any]:
        _validate_zine_id(zine_id)
        expected_revision = _validate_positive_revision(expected_revision)
        self._ensure_schema()
        with self.workspace._write_connection() as connection:
            row = connection.execute("SELECT * FROM zine_definitions WHERE id=?", (zine_id,)).fetchone()
            if row is None:
                raise WispError("zine_not_found", "The requested zine does not exist.", status_code=404)
            _require_expected_revision(expected_revision, 1)
            record = self._record(row, include_poems=False)
            return mark_trashed(connection, "zine", zine_id, name=record["title"], entity_revision=1,
                                expected_trash_revision=expected_trash_revision)

    def restore_zine(self, zine_id: str, *, expected_trash_revision: int) -> dict[str, Any]:
        _validate_zine_id(zine_id)
        self._ensure_schema()
        with self.workspace._write_connection() as connection:
            if connection.execute("SELECT 1 FROM zine_definitions WHERE id=?", (zine_id,)).fetchone() is None:
                raise WispError("zine_not_found", "The requested zine does not exist.", status_code=404)
            return mark_restored(connection, "zine", zine_id, expected_trash_revision=expected_trash_revision)

    @staticmethod
    def _record(row: Any, *, include_poems: bool = True) -> dict[str, Any]:
        encoded = row["definition_json"]
        if _sha(encoded.encode("utf-8")) != row["definition_sha256"]:
            raise WispError("publication_corrupt", "The saved publication definition failed its integrity check.", status_code=500)
        definition = _decode_json(encoded, expected=dict)
        result = {"zine_id": row["id"], "title": definition["title"],
                  "page_size": definition["page_size"], "template": definition["template"],
                  "poem_count": len(definition["poems"]), "created_at": row["created_at"],
                  "definition_sha256": row["definition_sha256"]}
        if include_poems:
            result["poems"] = definition["poems"]
        if "figures" in definition:
            result["figure_count"] = len(definition["figures"])
            if include_poems:
                result["figures"] = definition["figures"]
        for key in ("settings", "editorial", "draft_reference"):
            if key in definition:
                result[key] = definition[key]
        return result

    @staticmethod
    def _export_record(row: Any) -> dict[str, Any]:
        encoded = row["manifest_json"]
        if _sha(encoded.encode("utf-8")) != row["manifest_sha256"]:
            raise WispError("publication_corrupt", "The saved publication manifest failed its integrity check.", status_code=500)
        return _decode_json(encoded, expected=dict)

    def render(self, zine_id: str) -> dict[str, Any]:
        """Save an all-or-nothing export; retries verify and reuse existing output."""
        if self.get(zine_id)["template"] == STUDIO_TEMPLATE_VERSION:
            from .publishing_studio import PublishingStudio
            studio = PublishingStudio(self.workspace)
            preview = studio.get_preview(zine_id)
            return studio.export(zine_id, preview["preview_sha256"])
        with _RENDER_LOCK:
            record = self.get(zine_id)
            with self.workspace._read_connection() as connection:
                assert_not_trashed(connection, "zine", zine_id)
            if record["export"] is not None:
                for key in record["export"]["files"]:
                    self.artifact_path(zine_id, key)
                return record["export"]
            reader, imposed, manifest = render_publication(record)
            files = {"reader": ("reader.pdf", reader), "print": ("saddle-stitch.pdf", imposed)}
            manifest["files"] = {key: {"filename": name, "sha256": _sha(data), "bytes": len(data)}
                                 for key, (name, data) in files.items()}
            # The manifest includes exact text, editor snapshot, metadata and
            # embedding references. It is a private export, never a routine log.
            license_bytes = _font_paths()[1].read_bytes()
            files["font_license"] = ("FONT_LICENSE.txt", license_bytes)
            manifest["files"]["font_license"] = {"filename": "FONT_LICENSE.txt", "sha256": _sha(license_bytes), "bytes": len(license_bytes)}
            manifest_bytes = _json_bytes(manifest)
            files["manifest"] = ("manifest.json", manifest_bytes)
            export = {"zine_id": zine_id, "reader_pages": manifest["reader_pages"],
                      "sheets": manifest["sheets"], "page_size": record["page_size"],
                      "files": {key: {"filename": name, "sha256": _sha(data), "bytes": len(data)}
                                for key, (name, data) in files.items()}}
            export_json, export_sha = _encode_json(export, expected=dict, label="publication export")
            self._safe_root()
            self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
            destination = self.root / zine_id
            if destination.exists() or destination.is_symlink():
                raise WispError("publication_export_incomplete", "An unregistered export directory exists; leave it intact and create a new publication.", status_code=409)
            staging = Path(tempfile.mkdtemp(prefix=".render-", dir=self.root))
            try:
                for name, data in files.values():
                    with (staging / name).open("xb") as stream:
                        stream.write(data)
                        stream.flush()
                        os.fsync(stream.fileno())
                with self.workspace._write_connection() as connection:
                    # A concurrent delete during rendering must not publish late output.
                    assert_not_trashed(connection, "zine", zine_id)
                    move_into_place(staging, destination)
                    connection.execute("INSERT INTO zine_exports VALUES (?, ?, ?)", (zine_id, export_json, export_sha))
            except OSError as exc:
                raise WispError("publication_write_failed", "The publication could not be saved. Existing poems were not changed.", status_code=500) from exc
            finally:
                # This exact directory was created for this call, never user content.
                if staging.exists():
                    shutil.rmtree(staging)
            return export

    def artifact_path(self, zine_id: str, kind: str) -> Path:
        record = self.get(zine_id)
        export = record["export"]
        if export is None or kind not in export["files"]:
            raise WispError("publication_artifact_not_found", "Render this zine before opening that artifact.", status_code=404)
        file = export["files"][kind]
        # The path is selected only from backend-generated fixed filenames.
        allowed = {"reader": "reader.pdf", "print": "saddle-stitch.pdf", "manifest": "manifest.json", "font_license": "FONT_LICENSE.txt"}
        if kind not in allowed or file["filename"] != allowed[kind]:
            raise WispError("publication_corrupt", "The publication artifact record is invalid.", status_code=500)
        path = self.root / zine_id / allowed[kind]
        root = self._safe_root()
        if path.is_symlink() or path.parent.is_symlink() or not path.resolve().is_relative_to(root):
            raise WispError("publication_path_unsafe", "The publication artifact path is outside its private storage boundary.", status_code=409)
        try:
            content = path.read_bytes()
        except OSError as exc:
            raise WispError("publication_artifact_missing", "A saved publication artifact is unavailable.", status_code=409) from exc
        if _sha(content) != file["sha256"]:
            raise WispError("publication_corrupt", "A publication artifact failed its integrity check.", status_code=409)
        return path

    def _safe_root(self) -> Path:
        root = self.root.resolve()
        if self.root.is_symlink() or root.parent != self.workspace.root.resolve():
            raise WispError("publication_path_unsafe", "The publication storage path is outside its private workspace boundary.", status_code=409)
        return root


def _font_paths() -> tuple[Path, Path]:
    folder = Path(__file__).parent / "resources" / "fonts"
    return folder / "DejaVuSansMono.ttf", folder / "LICENSE_DEJAVU"


def _font() -> Any:
    try:
        from reportlab.pdfbase import pdfmetrics
        from reportlab.pdfbase.ttfonts import TTFont
    except ImportError as exc:
        raise WispError("publication_dependency_missing", "Install the updated engine dependencies to export a zine.", status_code=503) from exc
    path, license_path = _font_paths()
    if not path.is_file() or not license_path.is_file():
        raise WispError("publication_font_missing", "The licensed publication font or its notice is unavailable.", status_code=503)
    with _FONT_LOCK:
        if _FONT_NAME not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont(_FONT_NAME, str(path)))
    return pdfmetrics.getFont(_FONT_NAME)


def _validate_display(text: str, font: Any, *, poem_number: int, line_number: int) -> str:
    display = text.expandtabs(4)
    for character in display:
        # Do not silently draw .notdef boxes or attempt complex-script shaping.
        import unicodedata
        if ord(character) not in font.face.charToGlyph or unicodedata.category(character) in {"Cc", "Cf", "Mn", "Me"} or unicodedata.bidirectional(character) in {"R", "AL", "AN"}:
            raise WispError("publication_unsupported_glyph", f"Poem {poem_number}, line {line_number}: this print layout cannot faithfully render U+{ord(character):04X}. The poem was left unchanged.",
                            context={"poem_number": poem_number, "line_number": line_number, "codepoint": f"U+{ord(character):04X}"})
    return display


def impose_pairs(page_count: int) -> list[list[int]]:
    """One-based front/back pairs in outer-to-inner sheet order."""
    if isinstance(page_count, bool) or not isinstance(page_count, int) or page_count < 4 or page_count % 4:
        raise ValueError("Saddle-stitch page count must be a positive multiple of four.")
    return [pair for sheet in range(page_count // 4)
            for pair in ([page_count - 2 * sheet, 1 + 2 * sheet],
                         [2 + 2 * sheet, page_count - 1 - 2 * sheet])]


def render_publication(record: dict[str, Any]) -> tuple[bytes, bytes, dict[str, Any]]:
    """Pure deterministic rendering for one saved definition (no filesystem writes)."""
    template = record.get("template")
    if template == STUDIO_TEMPLATE_VERSION:
        from .publishing_studio_render import render_studio
        return render_studio(record)
    if template not in (LEGACY_TEMPLATE_VERSION, TEMPLATE_VERSION, RESEARCH_TEMPLATE_VERSION):
        raise WispError("publication_template_unsupported", "This zine uses an unavailable print template. Its saved edition was left unchanged.")
    styled = template in (TEMPLATE_VERSION, RESEARCH_TEMPLATE_VERSION)
    research = template == RESEARCH_TEMPLATE_VERSION
    if record.get("figures") and not research:
        raise WispError("publication_template_unsupported", "Research figures require their pinned research template.")
    figures = [validate_figure(figure) for figure in record.get("figures", [])] if research else []
    if len(figures) > MAX_FIGURES:
        raise WispError("invalid_zine_figures", "Choose at most eight pinned research figures.")
    font = _font()
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfgen.canvas import Canvas
    from pypdf import PdfReader, PdfWriter, Transformation
    import reportlab
    import pypdf

    width, height = PAGE_SIZES[record["page_size"]]
    margin, body_size, leading = 32.0, 10.0, 14.0
    content_width = width - 2 * margin
    pages: list[dict[str, Any]] = [{"kind": "cover"}]
    checked_title = _validate_display(record["title"], font, poem_number=0, line_number=0)
    if pdfmetrics.stringWidth(checked_title, _FONT_NAME, 17) > content_width:
        raise WispError("publication_title_overflow", "The zine title is too wide for this print size; shorten the title or choose a larger page.")
    for number, poem in enumerate(record["poems"], 1):
        heading = _validate_display(poem["name"], font, poem_number=number, line_number=0)
        authors = _validate_display(", ".join(poem.get("authors", [])), font, poem_number=number, line_number=0)
        if pdfmetrics.stringWidth(heading, _FONT_NAME, 13) > content_width or pdfmetrics.stringWidth(authors, _FONT_NAME, 9) > content_width:
            raise WispError("publication_heading_overflow", f"Poem {number}: its title or author line is too wide for this print size.", context={"poem_number": number})
        # Split only explicit newline sequences, retaining empty/terminal lines.
        lines = re.split(r"\r\n|\r|\n", poem["transformed_text"])
        first_capacity = max(1, math.floor((height - 2 * margin - 80) / leading))
        continued_capacity = max(1, math.floor((height - 2 * margin - 52) / leading))
        checked = []
        for index, raw_line in enumerate(lines, 1):
            line = _validate_display(raw_line, font, poem_number=number, line_number=index)
            if pdfmetrics.stringWidth(line, _FONT_NAME, body_size) > content_width:
                raise WispError("publication_line_overflow", f"Poem {number}, line {index} is too wide. Choose a larger page or edit deliberately; Wisp will not wrap, shrink, or truncate it.", context={"poem_number": number, "line_number": index})
            checked.append(line)
        # Bound line widths before computing prefix-based highlight geometry.
        highlights = _poem_highlights(poem, number) if styled else []
        offset = 0
        while offset < len(checked):
            capacity = first_capacity if offset == 0 else continued_capacity
            pages.append({"kind": "poem", "poem_number": number, "title": heading,
                          "authors": authors, "first_line": offset + 1,
                          "lines": checked[offset:offset + capacity], "continued": offset > 0})
            if styled:
                pages[-1]["highlights"] = highlights[offset:offset + capacity]
            offset += capacity
            if len(pages) > MAX_ZINE_PAGES - 3:
                raise WispError("publication_too_large", "This print layout supports at most 400 pages.")
    for figure in figures:
        pages.extend(figure_pages(figure, font=font, font_name=_FONT_NAME, width=width,
                                  height=height, margin=margin, validate_display=_validate_display))
        if len(pages) > MAX_ZINE_PAGES - 3:
            raise WispError("publication_too_large", "This print layout supports at most 400 pages.")
    pages.append({"kind": "colophon"})
    while len(pages) % 4:
        pages.append({"kind": "blank"})
    stream = io.BytesIO()
    canvas = Canvas(stream, pagesize=(width, height), invariant=1, pageCompression=1)
    canvas.setTitle(record["title"])
    canvas.setAuthor("Wisp")
    canvas.setCreator(template)
    for page_number, page in enumerate(pages, 1):
        canvas.setFillColorRGB(0.04, 0.04, 0.04)
        canvas.setStrokeColorRGB(0.15, 0.15, 0.15)
        if styled and page["kind"] != "blank":
            _draw_signal_marks(canvas, width, height, margin, page["kind"], page_number)
        if page["kind"] == "cover":
            canvas.setFont(_FONT_NAME, 9)
            canvas.drawString(margin, height - margin - 10, "W I S P  /  SIGNAL EDITIONS")
            canvas.line(margin, height - margin - 22, width - margin, height - margin - 22)
            canvas.setFont(_FONT_NAME, 17)
            canvas.drawString(margin, height * 0.57, checked_title)
            canvas.setFont(_FONT_NAME, 9)
            canvas.drawString(margin, height * 0.57 - 30, f"{len(record['poems']):02d} POEMS / {record['page_size']}")
            if research:
                canvas.drawString(margin, height * 0.57 - 45, f"{len(figures):02d} RESEARCH FIGURES")
        elif page["kind"] == "poem":
            canvas.setFont(_FONT_NAME, 8)
            canvas.drawString(margin, height - margin, f"SIGNAL {page['poem_number']:02d}" + (" / CONTINUED" if page["continued"] else ""))
            canvas.line(margin, height - margin - 9, width - margin, height - margin - 9)
            y = height - margin - 34
            if not page["continued"]:
                canvas.setFont(_FONT_NAME, 13)
                canvas.drawString(margin, y, page["title"])
                canvas.setFont(_FONT_NAME, 9)
                canvas.drawString(margin, y - 18, page["authors"])
                y -= 48
            canvas.setFont(_FONT_NAME, body_size)
            for line_index, line in enumerate(page["lines"]):
                if styled:
                    _draw_highlighted_line(canvas, margin, y, line, page["highlights"][line_index], body_size)
                else:
                    canvas.drawString(margin, y, line)
                y -= leading
        elif page["kind"] == "research_figure":
            figure_number, figure = next((i, f) for i, f in enumerate(figures, 1) if f["figure_id"] == page["figure_id"])
            draw_figure(canvas, figure, page, width=width, height=height, margin=margin,
                        font_name=_FONT_NAME, number=figure_number)
        elif page["kind"] == "colophon":
            canvas.setFont(_FONT_NAME, 9)
            colophon = ("END TRANSMISSION", "", "Set in DejaVu Sans Mono.",
                                          "Fonts: Bitstream / DejaVu.", "See FONT_LICENSE.txt.", "", "Made with Wisp.",
                                          "Exact source snapshots:", "manifest.json", "", "Print at actual size.", "Duplex: short-edge binding.", "Fold, nest, saddle stitch.")
            if styled:
                colophon = ("END TRANSMISSION", "", "Set in DejaVu Sans Mono.",
                            "Fonts: Bitstream / DejaVu.", "See FONT_LICENSE.txt.", "", "Made with Wisp.",
                            "Editor marks kept in color.", "", "Private edition record:",
                            "manifest.json - keep local.", "Not needed for printing.", "", "Print at actual size.",
                            "Duplex: short-edge binding.", "Fold, nest, saddle stitch.")
            for index, line in enumerate(colophon):
                canvas.drawString(margin, height - margin - 35 - index * 14, line)
        if page["kind"] != "blank":
            canvas.setFont(_FONT_NAME, 8)
            canvas.drawRightString(width - margin, 18, f"{page_number:03d}")
        canvas.showPage()
    canvas.save()
    reader_bytes = stream.getvalue()
    pdf = PdfReader(io.BytesIO(reader_bytes))
    # Use the serialized reader dimensions, not pre-serialization floats.
    # Even sub-point rounding differences can change renderer glyph hinting.
    reader_width = float(pdf.pages[0].mediabox.width)
    reader_height = float(pdf.pages[0].mediabox.height)
    writer = PdfWriter()
    pairs = impose_pairs(len(pages))
    for left, right in pairs:
        sheet = writer.add_blank_page(width=reader_width * 2, height=reader_height)
        sheet.merge_transformed_page(pdf.pages[left - 1], Transformation().translate(0, 0))
        sheet.merge_transformed_page(pdf.pages[right - 1], Transformation().translate(reader_width, 0))
    writer.add_metadata({"/Title": record["title"], "/Creator": template})
    imposed = io.BytesIO()
    writer.write(imposed)
    font_path, _ = _font_paths()
    manifest = {"version": 1, "title": record["title"], "template": template,
                "renderer": {"reportlab": reportlab.Version, "pypdf": pypdf.__version__, "python": platform.python_version()},
                "definition_sha256": record["definition_sha256"], "page_size": record["page_size"],
                "page_size_points": [width, height], "reader_pages": len(pages), "sheets": len(pages) // 4,
                "layout": {"font": "DejaVu Sans Mono", "font_sha256": _sha(font_path.read_bytes()),
                           "body_points": body_size, "leading_points": leading, "margin_points": margin,
                           "tab_columns": 4, "wrap": False, "shrink": False,
                           "newline_display": "CRLF, CR and LF break lines; raw strings remain in snapshots"},
                "print": {"mode": "saddle-stitch", "duplex": "short-edge", "scale": "100% / actual size",
                          "sheet_size_points": [reader_width * 2, reader_height], "pairs": pairs},
                "pages": pages, "poems": record["poems"]}
    if styled:
        manifest["layout"]["highlights"] = {
            "colors": {name: dict(colors) for name, colors in HIGHLIGHT_COLORS.items()},
            "source": "saved occurrence highlight flags",
            "offsets": "zero-based half-open display columns after tab expansion",
            "retained_marks": "Matches the editor, including marked words cycled back to their original text.",
        }
        manifest["layout"]["decoration"] = "signal-v2: margin ticks, broken signal bars, registration brackets; no poem-area overlays"
    if research:
        manifest["version"] = 2
        manifest["figures"] = figures
        manifest["layout"]["research_figures"] = {"version": 1, "rendering": "deterministic vector primitives from frozen data",
                                                  "caption_wrap": True, "source_text_in_pdf": False,
                                                  "private_manifest": "Exact settings, numeric chart data, source identities and checksums"}
    return reader_bytes, imposed.getvalue(), manifest


def _poem_highlights(poem: dict[str, Any], number: int) -> list[list[dict[str, int]]]:
    """Map saved word flags to display columns, never original-text offsets.

    An untransmitted poem legitimately has no occurrences, even if its session
    still contains an older model. Never infer missing marks from a text diff.
    """
    text = poem["transformed_text"]
    segments = poem.get("occurrences", [])
    spans: list[dict[str, int]] = []

    def mismatch() -> None:
        raise WispError("publication_snapshot_mismatch",
                        f"Poem {number}: the saved word highlights do not match its exact text. Load and save a new poem revision before making a new zine edition.",
                        context={"poem_number": number})

    if not isinstance(segments, list):
        mismatch()
    composed, originals = [], []
    cursor, source_cursor, occurrence = 0, 0, 0
    for segment in segments:
        if not isinstance(segment, dict) or not isinstance(segment.get("text"), str):
            mismatch()
        value = segment["text"]
        if segment.get("kind") == "word":
            identity, flag = segment.get("occurrence"), segment.get("highlight", -1)
            if (isinstance(identity, bool) or not isinstance(identity, (int, float)) or identity != occurrence
                    or isinstance(flag, bool) or not isinstance(flag, (int, float)) or flag not in (-1, 0, 1)
                    or not isinstance(segment.get("original"), str) or not segment["original"]):
                mismatch()
            for key, expected in (("start", source_cursor), ("end", source_cursor + len(segment["original"]))):
                value_offset = segment.get(key)
                if isinstance(value_offset, bool) or not isinstance(value_offset, (int, float)) or value_offset != expected:
                    mismatch()
            originals.append(segment["original"])
            source_cursor += len(segment["original"])
            if flag >= 0 and value:
                spans.append({"start": cursor, "end": cursor + len(value), "highlight": int(flag), "occurrence": occurrence})
            occurrence += 1
        elif segment.get("kind") == "separator":
            originals.append(value)
            source_cursor += len(value)
        else:
            mismatch()
        composed.append(value)
        cursor += len(value)
    if segments and ("".join(composed) != text or "".join(originals) != poem["original_text"]):
        mismatch()
    lines: list[list[dict[str, int]]] = []
    start, span_index = 0, 0
    boundaries = [(match.start(), match.end()) for match in re.finditer(r"\r\n|\r|\n", text)]
    boundaries.append((len(text), len(text)))
    for end, next_start in boundaries:
        raw = text[start:end]
        while span_index < len(spans) and spans[span_index]["end"] <= start:
            span_index += 1
        marks = []
        index = span_index
        while index < len(spans) and spans[index]["start"] < end:
            span = spans[index]
            left, right = max(start, span["start"]) - start, min(end, span["end"]) - start
            if left < right:
                marks.append({"start": len(raw[:left].expandtabs(4)), "end": len(raw[:right].expandtabs(4)),
                              "highlight": span["highlight"], "occurrence": span["occurrence"]})
            index += 1
        lines.append(marks)
        start = next_start
    return lines


def _rgb(hex_color: str) -> tuple[float, float, float]:
    return tuple(int(hex_color[index:index + 2], 16) / 255 for index in (1, 3, 5))


def _draw_highlighted_line(canvas: Any, x: float, y: float, line: str,
                           marks: list[dict[str, int]], size: float) -> None:
    from reportlab.pdfbase import pdfmetrics

    canvas.saveState()
    ascent, descent = pdfmetrics.getAscentDescent(_FONT_NAME, size)
    # No horizontal padding: punctuation and right-edge lines keep exact advance.
    for mark in marks:
        colors = HIGHLIGHT_COLORS["black" if mark["highlight"] == 0 else "orange"]
        left = pdfmetrics.stringWidth(line[:mark["start"]], _FONT_NAME, size)
        length = pdfmetrics.stringWidth(line[mark["start"]:mark["end"]], _FONT_NAME, size)
        canvas.setFillColorRGB(*_rgb(colors["background"]))
        canvas.rect(x + left, y + descent - 1, length, ascent - descent + 2, stroke=0, fill=1)
    # Each character is painted only once; prefix advances preserve positions.
    cursor = 0
    for mark in marks:
        if cursor < mark["start"]:
            canvas.setFillColorRGB(0.04, 0.04, 0.04)
            canvas.drawString(x + pdfmetrics.stringWidth(line[:cursor], _FONT_NAME, size), y, line[cursor:mark["start"]])
        colors = HIGHLIGHT_COLORS["black" if mark["highlight"] == 0 else "orange"]
        canvas.setFillColorRGB(*_rgb(colors["foreground"]))
        canvas.drawString(x + pdfmetrics.stringWidth(line[:mark["start"]], _FONT_NAME, size), y, line[mark["start"]:mark["end"]])
        cursor = mark["end"]
    if cursor < len(line) or not line:
        canvas.setFillColorRGB(0.04, 0.04, 0.04)
        canvas.drawString(x + pdfmetrics.stringWidth(line[:cursor], _FONT_NAME, size), y, line[cursor:])
    canvas.restoreState()


def _draw_signal_marks(canvas: Any, width: float, height: float, margin: float,
                       kind: str, page_number: int, *, cover_label: str = "[ SIGNAL / 02 ]") -> None:
    """Vector-only print decoration; no unresolved UI artwork is embedded."""
    canvas.saveState()
    canvas.setStrokeColorRGB(*_rgb("#050505"))
    canvas.setLineWidth(0.6)
    for x, direction in ((16, 1), (width - 16, -1)):
        for y, vertical in ((height - 16, -1), (16, 1)):
            canvas.line(x, y, x + direction * 7, y)
            canvas.line(x, y, x, y + vertical * 7)
    canvas.setFillColorRGB(*_rgb("#e55715"))
    for offset, length in ((0, 16), (19, 4), (26, 8), (39, 2)):
        canvas.rect(margin + offset, 20, length, 2, stroke=0, fill=1)
    canvas.setStrokeColorRGB(*_rgb("#e55715"))
    for index in range(5):
        y = height - margin - 58 - index * 5
        canvas.line(19, y, 23 + (3 if index == page_number % 5 else 0), y)
    if kind == "cover":
        y = height * 0.36
        canvas.setLineWidth(0.7)
        canvas.line(margin, y, width - margin, y)
        for offset, length, depth in ((0, 30, 5), (34, 8, 3), (47, 15, 5), (67, 3, 2)):
            canvas.rect(margin + offset, y - depth, length, depth, stroke=0, fill=1)
        canvas.setFillColorRGB(*_rgb("#050505"))
        canvas.setFont(_FONT_NAME, 7)
        if cover_label:
            canvas.drawString(margin, y - 20, cover_label)
    canvas.restoreState()


def _validate_zine_id(value: str) -> None:
    if not isinstance(value, str) or not _ZINE_ID.fullmatch(value):
        raise WispError("invalid_zine_id", "The publication identifier is invalid.")


def _json_bytes(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def _sha(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()
