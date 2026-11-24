"""Zines: CRUD with revisions, layouts, assets and imposition of Chromium-printed PDFs (reader / imposed)."""
from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any

from ...errors import WispError
from ..db import Database
from ..util import (clean_description, clean_name, dumps, err, loads, new_id, not_found, now, reject_unknown,
                    require_object, sha256_file)
from .assets import import_asset
from .fonts import get_fonts
from .house import FORMATS, MM, paper_dimensions, reader_dimensions
from . import impose_pdf
from .impose import geometry, sheet_specs
from .jobs import ZineJobs
from . import layouts as lay
from . import model2
from ..riso import clean_riso
from .model import normalise_size, normalise_theme
from .resolve import Resolver

FORMAT_PAGES_COUNT = {"mini8": 8, "two_sheet16": 16}
SUMMARY_COLUMNS = ("id", "title", "description", "format", "page_size", "revision", "created_at", "updated_at", "deleted_at")


class Zines:
    def __init__(self, db: Database, compose: Any, observe: Any, root: Path) -> None:
        self.db, self.root = db, Path(root)
        self.resolver = Resolver(db, compose, observe, self.root / "assets")
        # PDFs the desktop app prints with Chromium arrive in the engine's run directory (SPECULATE_RUN_DIR, set by the
        # launcher) or, always, in <data root>/inbox.
        self.input_roots: list[Path] = [self.root / "inbox"]
        if os.environ.get("SPECULATE_RUN_DIR"):
            self.input_roots.insert(0, Path(os.environ["SPECULATE_RUN_DIR"]))
        self.jobs = ZineJobs(db)

    # ----- rows -------------------------------------------------------------------
    def get_row(self, zine_id: str, *, include_deleted: bool = False, adopt: bool = True):
        row = self.db.one("SELECT * FROM zine WHERE id=?", (zine_id,))
        if row is None or (row["deleted_at"] and not include_deleted):
            raise not_found("zine", zine_id)
        return self._adopt(row) if adopt else row

    def _convert_v1(self, row) -> list[dict]:
        def variant_group(vid: str) -> str | None:
            found = self.db.one("SELECT group_id FROM variant WHERE id=?", (vid,))
            return found["group_id"] if found else None

        converted = lay.convert_pages_v1(loads(row["pages"], []), row["format"], row["page_size"], loads(row["custom_mm"]),
                                         row["id"], variant_group)
        return self._pages_v2(converted, row["format"], clean_riso(None), row["id"])

    def _adopt(self, row):
        """Template (version 1) zines are retired and the schema v6 migration converts every readable one. A row that
        is still version 1 (the migration left it because it could not convert it) gets one more try here, in place;
        if that fails too it is returned as it is and never crashes a read."""
        if row["version"] != 1:
            return row
        try:
            pages = self._convert_v1(row)
        except Exception:
            return row
        with self.db.tx():
            self.db.run("UPDATE zine SET pages_v1=COALESCE(pages_v1, pages), pages=?, version=2, updated_at=updated_at "
                        "WHERE id=? AND version=1", (dumps(pages), row["id"]))
        return self.db.one("SELECT * FROM zine WHERE id=?", (row["id"],))

    def _references_v2(self, pages: list[dict]) -> list[dict]:
        out = []
        for i, page in enumerate(pages):
            bg = page.get("background", {}).get("asset_id")
            if bg:
                out.append({"kind": "asset", "id": bg, "page_index": i, "missing": not self.resolver.asset_exists(bg)})
            for f in page["frames"]:
                vid = f.get("variant_id") if f["type"] in ("composition", "context") else None
                if vid:
                    info = self.resolver.variant_info(vid)
                    out.append({"kind": "variant", "id": vid, "revision": f.get("revision"), "page_index": i, "frame_id": f["id"],
                                "latest_revision": info["revision"] if info else None,
                                "trashed": bool(info and info["deleted"]), "missing": info is None})
                if f["type"] == "context" and f.get("group_id"):
                    out.append({"kind": "group", "id": f["group_id"], "page_index": i, "frame_id": f["id"],
                                "trashed": not self.resolver.group_exists(f["group_id"])})
                if f["type"] == "image" and f.get("asset_id"):
                    out.append({"kind": "asset", "id": f["asset_id"], "page_index": i, "frame_id": f["id"],
                                "missing": not self.resolver.asset_exists(f["asset_id"])})
        return out

    def finished_size_mm(self, row, paper: Any = None) -> tuple[float, float]:
        custom = loads(row["custom_mm"])
        if row["format"] == "reader":
            return reader_dimensions(row["page_size"], custom)
        geo = geometry(*paper_dimensions(row["page_size"], custom, paper))
        return geo.panel_w / MM, geo.panel_h / MM

    def zine_dict(self, row, *, full: bool = True) -> dict:
        pages = loads(row["pages"], []) if row["version"] == 2 else []     # an unconvertible v1 row shows no pages
        out = {k: row[k] for k in SUMMARY_COLUMNS}
        out.update(version=row["version"], riso=loads(row["riso"], {}),
                   custom_mm=loads(row["custom_mm"]), theme=loads(row["theme"], {}), page_count=len(pages),
                   export_count=self.db.one("SELECT COUNT(*) AS n FROM zine_export WHERE zine_id=?", (row["id"],))["n"],
                   template_version=lay.TEMPLATE_VERSION_V2)
        try:
            w, h = self.finished_size_mm(row)
            out["finished_size_mm"] = {"w_mm": round(w, 2), "h_mm": round(h, 2)}
        except WispError:
            out["finished_size_mm"] = None
        if full:
            out["pages"] = pages
            out["references"] = self._references_v2(pages)
        return out

    def zine(self, zine_id: str, *, include_deleted: bool = False) -> dict:
        return self.zine_dict(self.get_row(zine_id, include_deleted=include_deleted))

    def list(self, q: str | None = None) -> list[dict]:
        out = []
        for row in self.db.all("SELECT * FROM zine WHERE deleted_at IS NULL ORDER BY updated_at DESC, rowid DESC"):
            row = self._adopt(row)
            if q and q.casefold() not in (row["title"] + " " + row["description"]).casefold():
                continue
            out.append(self.zine_dict(row, full=False))
        return out

    # ----- create / patch ------------------------------------------------------------
    def _default_pages_v2(self, fmt: str, title: str, page_size: str, custom: dict | None, zine_id: str) -> list[dict]:
        w, h = lay.finished_page_size(fmt, page_size, custom)
        count = FORMAT_PAGES_COUNT.get(fmt, 2)
        pages = []
        for i in range(count):
            n = iter(range(100))
            make_id = lambda p, i=i, n=n: lay.stable_id("f", zine_id, i, p, next(n))
            layout = "cover" if i == 0 else "blank"
            frames = lay.expand_layout(layout, w, h, {"title": title}, make_id)
            for z, f in enumerate(frames):
                f["z"] = z
            pages.append(lay.make_page(layout, frames, lay.stable_id("pg", zine_id, i)))
        return pages

    def _pages_v2(self, pages: Any, fmt: str, riso: dict, zine_id: str) -> list[dict]:
        return model2.clean_pages(pages, fmt, riso, self.resolver, zine_id)

    def create(self, payload: Any) -> dict:
        payload = require_object(payload)
        reject_unknown(payload, {"title", "description", "format", "page_size", "custom_mm", "theme", "pages", "version", "riso"})
        title = clean_name(payload.get("title"), "title")
        description = clean_description(payload.get("description"))
        fmt = payload.get("format")
        if fmt not in FORMATS:
            raise err("invalid_request", "format must be one of " + ", ".join(FORMATS) + ".", 422, field="format")
        version = payload.get("version", 2)
        if type(version) is int and version == 1:
            raise err("invalid_request", "Template (version 1) zines are retired; new zines use the freeform model (version 2).",
                      422, field="version")
        if version != 2 or type(version) is not int:
            raise err("invalid_request", "version must be 2 (freeform frames); template (version 1) zines are retired.", 422,
                      field="version")
        page_size, custom = normalise_size(fmt, payload.get("page_size"), payload.get("custom_mm"))
        theme = normalise_theme(payload.get("theme"))
        zine_id, stamp = new_id("zine"), now()
        riso = clean_riso(payload.get("riso"))
        pages = payload.get("pages")
        pages = (self._pages_v2(pages, fmt, riso, zine_id) if pages is not None
                 else self._default_pages_v2(fmt, title, page_size, custom, zine_id))
        with self.db.tx():
            self.db.run("INSERT INTO zine(id,title,description,format,page_size,custom_mm,theme,pages,revision,created_at,updated_at,"
                        "version,riso) VALUES(?,?,?,?,?,?,?,?,0,?,?,?,?)",
                        (zine_id, title, description, fmt, page_size, dumps(custom) if custom else None, dumps(theme), dumps(pages),
                         stamp, stamp, version, dumps(riso)))
        return self.zine(zine_id)

    @staticmethod
    def _need_v2(row) -> None:
        if row["version"] != 2:
            raise err("zine_model_v1", "This template (version 1) zine could not be converted to the freeform model, "
                      "so it cannot be edited or printed.", 409)

    def patch(self, zine_id: str, payload: Any) -> dict:
        payload = require_object(payload)
        reject_unknown(payload, {"expected_revision", "title", "description", "format", "page_size", "custom_mm", "theme", "pages",
                                 "riso", "version", "background", "guides"})
        row = self.get_row(zine_id)
        self._need_v2(row)
        expected = payload.get("expected_revision")
        if type(expected) is not int or expected < 0:
            raise err("invalid_request", "expected_revision must be a non-negative integer.", 422, field="expected_revision")
        if expected != row["revision"]:
            raise err("stale_revision", "The zine changed since it was loaded.", 409, current_revision=row["revision"])
        if "version" in payload and payload["version"] != row["version"]:
            raise err("invalid_request", "A zine's model version changes only through POST /zines/{id}/upgrade.", 422, field="version")
        for key in ("background", "guides"):
            if key in payload:
                raise err("invalid_request", f"{key} belongs to a page: send it inside pages[].", 422, field=key)
        fmt = payload.get("format", row["format"])
        if fmt not in FORMATS:
            raise err("invalid_request", "format must be one of " + ", ".join(FORMATS) + ".", 422, field="format")
        size_given = "page_size" in payload or "custom_mm" in payload or fmt != row["format"]
        if size_given:
            page_size, custom = normalise_size(fmt, payload.get("page_size", row["page_size"] if fmt == row["format"] else None),
                                               payload.get("custom_mm", loads(row["custom_mm"]) if "page_size" not in payload else None))
        else:
            page_size, custom = row["page_size"], loads(row["custom_mm"])
        title = clean_name(payload["title"], "title") if "title" in payload else row["title"]
        description = clean_description(payload["description"]) if "description" in payload else row["description"]
        theme = normalise_theme(payload.get("theme"), loads(row["theme"], {}))
        pages_in = payload["pages"] if "pages" in payload else loads(row["pages"], [])
        old_riso = loads(row["riso"], clean_riso(None))
        report = None
        riso = clean_riso(payload.get("riso"), old_riso) if "riso" in payload else old_riso
        if riso["enabled"] and (not old_riso["enabled"] or set(riso["inks"]) != set(old_riso["inks"])
                                or riso["paper"] != old_riso["paper"]):
            if not isinstance(pages_in, list):
                raise err("invalid_request", "pages must be a list.", 422, field="pages")
            # Turning riso on (or changing the ink set): every colour becomes the nearest ink and tint, and the
            # studio is told what changed. Colours already inside the new set are kept as they are.
            pages_in, report = model2.to_riso(pages_in, riso["inks"], riso["paper"])
        pages = self._pages_v2(pages_in, fmt, riso, zine_id)
        with self.db.tx():
            cur = self.db.run("UPDATE zine SET title=?,description=?,format=?,page_size=?,custom_mm=?,theme=?,pages=?,riso=?,"
                              "revision=revision+1,updated_at=? WHERE id=? AND revision=?",
                              (title, description, fmt, page_size, dumps(custom) if custom else None, dumps(theme), dumps(pages),
                               dumps(riso), now(), zine_id, expected))
            if cur.rowcount == 0:
                raise err("stale_revision", "The zine changed since it was loaded.", 409)
        out = self.zine(zine_id)
        if report is not None:
            out["riso_report"] = report
        return out

    def upgrade(self, zine_id: str, payload: Any) -> dict:
        """POST /zines/{id}/upgrade: the one-time v1 -> v2 conversion of a single zine (the original pages are kept)."""
        payload = require_object(payload)
        reject_unknown(payload, {"expected_revision"})
        row = self.get_row(zine_id, adopt=False)
        expected = payload.get("expected_revision")
        if type(expected) is not int or expected != row["revision"]:
            raise err("stale_revision" if type(expected) is int else "invalid_request", "expected_revision must match the zine's revision.",
                      409 if type(expected) is int else 422, current_revision=row["revision"])
        if row["version"] == 2:
            raise err("zine_already_v2", "This zine already uses the freeform model.", 409)
        try:
            converted = self._convert_v1(row)
        except Exception as exc:
            raise err("zine_model_v1", "This template (version 1) zine could not be converted.", 409) from exc
        with self.db.tx():
            self.db.run("UPDATE zine SET pages_v1=?, pages=?, version=2, revision=revision+1, updated_at=? WHERE id=? AND revision=?",
                        (row["pages"], dumps(converted), now(), zine_id, expected))
        return self.zine(zine_id)

    # ----- pages (layouts) -----------------------------------------------------------------
    def layouts(self, width_mm: float, height_mm: float) -> dict:
        if not 20 <= width_mm <= 2000 or not 20 <= height_mm <= 2000:
            raise err("invalid_request", "width_mm and height_mm must be 20-2000.", 422)
        return {"page": {"w_mm": width_mm, "h_mm": height_mm}, "layouts": lay.describe_layouts(width_mm, height_mm),
                "model": lay.TEMPLATE_VERSION_V2}

    def add_page(self, zine_id: str, payload: Any) -> dict:
        """POST /zines/{id}/pages {expected_revision, layout, index?, replace?, params?}.

        Reader zines gain a page (inserted at `index`, default the end). Imposed formats have a fixed page count, so
        there the layout replaces the page at `index`."""
        payload = require_object(payload)
        reject_unknown(payload, {"expected_revision", "layout", "index", "replace", "params"})
        row = self.get_row(zine_id)
        self._need_v2(row)
        expected = payload.get("expected_revision")
        if type(expected) is not int or expected < 0:
            raise err("invalid_request", "expected_revision must be a non-negative integer.", 422, field="expected_revision")
        if expected != row["revision"]:
            raise err("stale_revision", "The zine changed since it was loaded.", 409, current_revision=row["revision"])
        layout = payload.get("layout")
        if layout not in lay.LAYOUTS:
            raise err("invalid_request", "layout must be one of " + ", ".join(lay.LAYOUTS) + ".", 422, field="layout")
        params = payload.get("params") or {}
        if not isinstance(params, dict):
            raise err("invalid_request", "params must be an object.", 422, field="params")
        pages = loads(row["pages"], [])
        index = payload.get("index")
        replace = payload.get("replace", row["format"] != "reader")
        if type(replace) is not bool:
            raise err("invalid_request", "replace must be true or false.", 422, field="replace")
        if row["format"] != "reader" and not replace:
            raise err("zine_page_count_fixed", f"{row['format']} zines have a fixed page count; give an index to replace a page.", 422)
        limit = len(pages) - 1 if replace else len(pages)
        if index is None:
            if replace:
                raise err("invalid_request", "index is required when replacing a page.", 422, field="index")
            index = len(pages)
        if type(index) is not int or not 0 <= index <= limit:
            raise err("invalid_request", f"index must be 0-{limit}.", 422, field="index")
        w, h = lay.finished_page_size(row["format"], row["page_size"], loads(row["custom_mm"]))
        pid = new_id("pg")
        frames = lay.expand_layout(layout, w, h, params, lambda p: new_id("f"))
        for z, f in enumerate(frames):
            f["z"] = z
        page = lay.make_page(layout, frames, pid)
        if replace:
            page["background"] = pages[index].get("background", page["background"])
            pages[index] = page
        else:
            pages.insert(index, page)
        riso = loads(row["riso"], clean_riso(None))
        valid = self._pages_v2(pages, row["format"], riso, zine_id)
        with self.db.tx():
            cur = self.db.run("UPDATE zine SET pages=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?",
                              (dumps(valid), now(), zine_id, expected))
            if cur.rowcount == 0:
                raise err("stale_revision", "The zine changed since it was loaded.", 409)
        return self.zine(zine_id)

    # ----- assets ---------------------------------------------------------------------
    def add_asset(self, zine_id: str, payload: Any) -> dict:
        payload = require_object(payload)
        reject_unknown(payload, {"path"})
        self.get_row(zine_id)
        return {"asset": import_asset(payload.get("path"), self.root / "assets")}

    def asset_file(self, sha: str, filter_: str | None, separate: str | None, mode: str | None, inks: str | None,
                   cell: int | None, max_edge: int | None) -> dict:
        """GET /zines/assets/{id}: the original, a filtered derivative or one ink's separation. Returns {path, media_type, created}."""
        from . import derivatives
        if not isinstance(sha, str) or len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
            raise err("invalid_request", "The asset id is a 64-character hex sha256.", 422, field="asset_id")
        source = self.resolver.asset_path(sha)
        if source is None:
            raise not_found("asset", sha)
        spec = derivatives.parse_spec(filter_, separate, mode, inks, cell, max_edge)
        path, created = derivatives.derive(source, sha, spec, self.root / "assets" / "derived")
        media = "image/png" if path.suffix == ".png" else "image/jpeg"
        return {"path": path, "media_type": media, "created": created, "op": spec["op"]}

    def _snapshot(self, row) -> dict:
        return {"zine_id": row["id"], "revision": row["revision"], "title": row["title"], "format": row["format"],
                "page_size": row["page_size"], "custom_mm": loads(row["custom_mm"]), "theme": loads(row["theme"], {}),
                "pages": loads(row["pages"], [])}

    def _page_size_pt(self, snap: dict, paper: Any) -> tuple[float, float]:
        if snap["format"] == "reader":
            if paper is not None:
                raise err("invalid_request", "paper only applies to imposed zine formats.", 422, field="paper")
            w, h = reader_dimensions(snap["page_size"], snap["custom_mm"])
            return w * MM, h * MM
        geo = geometry(*paper_dimensions(snap["page_size"], snap["custom_mm"], paper))
        return geo.panel_w, geo.panel_h

    # ----- export names ------------------------------------------------------------------
    @staticmethod
    def _paper_label(paper: Any, snap: dict) -> str | None:
        if snap["format"] == "reader":
            return None
        value = paper if paper is not None else (snap["custom_mm"] if snap["page_size"] == "custom" else snap["page_size"])
        if isinstance(value, dict):
            return f"{value['w_mm']:g}x{value['h_mm']:g}mm"
        return value

    # ----- imposition from Chromium PDFs -------------------------------------------------------
    @staticmethod
    def _out_path(value: Any, field: str, *, directory: bool, overwrite: bool) -> Path | None:
        if value is None:
            return None
        if not isinstance(value, str) or not value.strip() or len(value) > 4096 or not Path(value).is_absolute():
            raise err("invalid_request", f"{field} must be an absolute path.", 422, field=field)
        path = Path(value)
        if directory:
            if path.exists() and not path.is_dir():
                raise err("invalid_request", f"{field} is not a folder.", 422, field=field)
            return path
        if path.suffix.lower() != ".pdf" or not path.parent.is_dir():
            raise err("invalid_request", f"{field} must be a .pdf file in an existing folder.", 422, field=field)
        if path.exists() and not overwrite:
            raise err("output_exists", "That file already exists. Send overwrite: true to replace it.", 409, field=field)
        return path

    def impose(self, zine_id: str, payload: Any) -> dict:
        """POST /zines/{id}/impose: Chromium's page PDF(s) -> imposed sheets (or, for the reader format, a stamped PDF)."""
        payload = require_object(payload)
        reject_unknown(payload, {"pages_pdf_path", "format", "paper", "finished", "marks", "separations", "per_ink_files",
                                 "output_path", "output_dir", "overwrite"})
        row = self.get_row(zine_id)
        self._need_v2(row)
        fmt = row["format"]
        # "reader" is also allowed on a booklet zine: one page per zine page, at the finished size, no imposition
        as_reader = fmt == "reader" or payload.get("format") == "reader"
        if payload.get("format") is not None and payload["format"] != fmt and payload["format"] != "reader":
            raise err("zine_format_mismatch", f"This zine is {fmt}, not {payload['format']}.", 422, field="format", zine_format=fmt)
        marks = payload.get("marks", True)
        per_ink = payload.get("per_ink_files", False)
        overwrite = payload.get("overwrite", False)
        for name, value in (("marks", marks), ("per_ink_files", per_ink), ("overwrite", overwrite)):
            if type(value) is not bool:
                raise err("invalid_request", f"{name} must be true or false.", 422, field=name)
        pages = loads(row["pages"], [])
        page_count = len(pages)
        paper = payload.get("paper")
        custom = loads(row["custom_mm"])
        if as_reader and paper is not None:
            raise err("invalid_request", "paper only applies to imposed zine formats.", 422, field="paper")
        # --- which PDFs
        seps = payload.get("separations")
        riso = loads(row["riso"], clean_riso(None))
        plates: list[tuple[str, str | None, Path]] = []
        if seps is not None:
            if payload.get("pages_pdf_path") is not None:
                raise err("invalid_request", "Send pages_pdf_path or separations, not both.", 422, field="separations")
            if not riso["enabled"]:
                raise err("riso_not_enabled", "This zine is not in riso mode.", 422)
            if not isinstance(seps, list) or any(not isinstance(s, dict) or set(s) != {"ink", "pages_pdf_path"} for s in seps):
                raise err("invalid_request", "separations is a list of {ink, pages_pdf_path}.", 422, field="separations")
            inks = [s["ink"] for s in seps]
            if sorted(inks) != sorted(riso["inks"]):
                raise err("riso_separations_mismatch", "Send exactly one separation for each of the zine's inks.", 422,
                          expected=riso["inks"], got=inks)
            by_ink = {s["ink"]: s for s in seps}
            from ..riso import INK_IDS
            for ink in riso["inks"]:          # plate order = the zine's ink order
                plates.append((INK_IDS[ink]["name"], ink, impose_pdf.safe_input(by_ink[ink]["pages_pdf_path"], self.input_roots,
                                                                                   f"separations[{ink}].pages_pdf_path")))
        else:
            plates.append(("", None, impose_pdf.safe_input(payload.get("pages_pdf_path"), self.input_roots)))
        # --- geometry and checks
        title = row["title"]
        if as_reader:
            if fmt == "reader":
                fw, fh = reader_dimensions(row["page_size"], custom)
                expected = (fw * MM, fh * MM)
            else:
                pw, ph = self.finished_size_mm(row)
                expected = (pw * MM, ph * MM)
            geo = None
            specs = []
        else:
            geo = geometry(*paper_dimensions(row["page_size"], custom, paper))
            specs = sheet_specs(fmt)
            expected = (geo.panel_w, geo.panel_h)
            finished = payload.get("finished")
            if finished is not None:
                if not isinstance(finished, dict) or set(finished) != {"w_mm", "h_mm"} or any(
                        type(v) not in (int, float) or not 10 <= v <= 1500 for v in finished.values()):
                    raise err("invalid_request", "finished is {w_mm, h_mm}.", 422, field="finished")
                expected = (finished["w_mm"] * MM, finished["h_mm"] * MM)
        readers = []
        for label, ink, path in plates:
            name = f"{label or 'The PDF'}" if ink else "The PDF"
            reader = impose_pdf.open_pdf(path, page_count, name if not ink else f"The {label} separation")
            impose_pdf.check_sizes(reader, expected[0], expected[1], name if not ink else f"The {label} separation", exact=as_reader)
            readers.append(impose_pdf.Plate(label, ink, reader))
        # --- build
        slug = re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-")[:40] or "zine"
        paper_label = None if as_reader else self._paper_label(paper, self._snapshot(row))
        outputs: list[tuple[str, bytes, str | None]] = []       # (filename, bytes, ink)
        if as_reader:
            for plate in readers:
                data = impose_pdf.stamp_reader(plate.reader, title)
                outputs.append((f"{slug}-reader{'-' + plate.ink if plate.ink else ''}.pdf", data, plate.ink))
            sheets = 0
        else:
            sheets = len(specs)
            built = impose_pdf.impose(readers, geo, specs, get_fonts(), marks=marks, title=title, page_count=page_count,
                                      per_plate=bool(per_ink and seps is not None))
            for plate, writer in built:
                data = impose_pdf.finish(writer, title, "Speculate imposed zine" + (f" - {plate.label} plate" if plate else ""))
                suffix = f"-{plate.ink}" if plate else ("-separations" if seps is not None else "")
                outputs.append((f"{slug}-imposed{suffix}-{paper_label}.pdf", data, plate.ink if plate else None))
        # --- write and record
        single = self._out_path(payload.get("output_path"), "output_path", directory=False, overwrite=overwrite)
        folder = self._out_path(payload.get("output_dir"), "output_dir", directory=True, overwrite=overwrite)
        if single is not None and len(outputs) > 1:
            raise err("invalid_request", "This request produces several files: use output_dir.", 422, field="output_path")
        records = []
        for filename, data, ink in outputs:
            export_id = new_id("zexp")
            if single is not None:
                target = single
            else:
                base = folder or (self.root / "exports" / zine_id / export_id)
                target = base / filename
                if target.exists() and not overwrite:
                    raise err("output_exists", "That file already exists. Send overwrite: true to replace it.", 409, path=str(target))
            impose_pdf.write_atomic(target, data)
            digest = sha256_file(target)
            label = paper_label
            if ink is not None:
                label = f"{paper_label or 'reader'} · {ink}"
            elif seps is not None:
                label = f"{paper_label} · separations"
            kind = "reader" if as_reader else "imposed"
            with self.db.tx():
                self.db.run("INSERT INTO zine_export(id,zine_id,revision,kind,paper,path,sha256,created_at) VALUES(?,?,?,?,?,?,?,?)",
                            (export_id, zine_id, row["revision"], kind, label, str(target), digest, now()))
            records.append(self.export_dict(self.db.one("SELECT * FROM zine_export WHERE id=?", (export_id,))))
        return {"export": records[0], "exports": records, "format": fmt, "pages": page_count, "sheets": sheets,
                "plates": len(readers), "output_pages": sheets * len(readers) if not as_reader else page_count * len(readers),
                "marks": marks and not as_reader}

    @staticmethod
    def export_dict(row) -> dict:
        return {"id": row["id"], "zine_id": row["zine_id"], "revision": row["revision"], "kind": row["kind"],
                "paper": row["paper"], "path": row["path"], "sha256": row["sha256"], "created_at": row["created_at"]}

    def exports(self, zine_id: str) -> list[dict]:
        self.get_row(zine_id, include_deleted=True)
        return [self.export_dict(r) for r in self.db.all(
            "SELECT * FROM zine_export WHERE zine_id=? ORDER BY created_at DESC, rowid DESC", (zine_id,))]
