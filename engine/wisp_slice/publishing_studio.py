"""Versioned publishing drafts, exact PDF previews and explicit frozen export."""
from __future__ import annotations

from copy import deepcopy
import io
import json
import os
from pathlib import Path
import re
import shutil
import tempfile

from .fsmove import move_into_place
from .candidate_store import encode, name, request_key, revision
from .errors import WispError
from .publishing import (
    PublicationStore, STUDIO_TEMPLATE_VERSION, MAX_ZINE_POEMS, MAX_ZINE_PAGES,
    _RENDER_LOCK, _sha, _json_bytes, _font_paths, _validate_zine_id, render_publication,
)
from .publishing_studio_render import normalize_layout
from .research_figures import validate_figure, MAX_FIGURES
from .trash import assert_not_trashed
from .workspace import _decode_json, _utc_now

MAX_PREVIEW_BYTES = 128 * 1024 * 1024
MAX_STUDIO_RECORDS = 256
KINDS = {"draft": "pubdraft", "collection": "pubcollection", "template": "pubtemplate"}


def _identifier(value, kind):
    if not isinstance(value, str) or not re.fullmatch(KINDS[kind] + r"-[0-9a-f]{32}", value):
        raise WispError("invalid_publication_id", "Choose a saved publishing draft, collection or template.")
    return value


def _checked_json(text, checksum):
    if not isinstance(text, str) or _sha(text.encode("utf-8")) != checksum:
        raise WispError("publication_corrupt", "The saved publishing record failed its integrity check.", status_code=409)
    return _decode_json(text, expected=dict)


class PublishingStudio:
    def __init__(self, workspace, figure_resolver=None):
        self.workspace = workspace
        self.publications = PublicationStore(workspace)
        self.figure_resolver = figure_resolver

    def _ensure_schema(self):
        self.publications._ensure_schema()
        with self.workspace._write_connection() as connection:
            connection.execute("""CREATE TABLE IF NOT EXISTS publishing_revisions (
                kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,sha256 TEXT NOT NULL,
                PRIMARY KEY(kind,id,revision))""")
            connection.execute("""CREATE TABLE IF NOT EXISTS publishing_current (
                kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(kind,id),
                FOREIGN KEY(kind,id,revision) REFERENCES publishing_revisions(kind,id,revision))""")
            connection.execute("""CREATE TABLE IF NOT EXISTS publishing_requests (
                scope TEXT NOT NULL,key TEXT NOT NULL,request_sha256 TEXT NOT NULL,payload TEXT NOT NULL,sha256 TEXT NOT NULL,
                PRIMARY KEY(scope,key))""")
            connection.execute("""CREATE TABLE IF NOT EXISTS zine_previews (
                zine_id TEXT PRIMARY KEY REFERENCES zine_definitions(id),manifest_json TEXT NOT NULL,manifest_sha256 TEXT NOT NULL)""")
            for table in ("publishing_revisions", "publishing_requests", "zine_previews"):
                for action in ("UPDATE", "DELETE"):
                    connection.execute(f"CREATE TRIGGER IF NOT EXISTS {table}_no_{action.lower()} BEFORE {action} ON {table} BEGIN SELECT RAISE(ABORT,'Publishing evidence is immutable'); END")

    def _get(self, connection, kind, record_id, version=None):
        if version is None:
            row = connection.execute("SELECT r.* FROM publishing_revisions r JOIN publishing_current c USING(kind,id,revision) WHERE kind=? AND id=?", (kind, record_id)).fetchone()
        else:
            row = connection.execute("SELECT * FROM publishing_revisions WHERE kind=? AND id=? AND revision=?", (kind, record_id, version)).fetchone()
        if row is None:
            raise WispError("publication_record_not_found", "This publishing record or revision is unavailable.", status_code=404)
        return {**_checked_json(row["payload"], row["sha256"]), "snapshot_sha256": row["sha256"]}

    def get(self, kind, record_id, version=None):
        _identifier(record_id, kind)
        if version is not None:
            revision(version)
        self._ensure_schema()
        with self.workspace._read_connection() as connection:
            return self._get(connection, kind, record_id, version)

    def list(self, kind):
        self._ensure_schema()
        with self.workspace._read_connection() as connection:
            rows = connection.execute("SELECT r.* FROM publishing_revisions r JOIN publishing_current c USING(kind,id,revision) WHERE kind=? ORDER BY id LIMIT 4096", (kind,))
            return [{key: value for key, value in {**_checked_json(row["payload"], row["sha256"]), "snapshot_sha256": row["sha256"]}.items()
                     if key in (kind + "_id", "name", "revision", "updated_at", "created_at", "snapshot_sha256", "archived")}
                    for row in rows]

    def _receipt(self, connection, scope, key, request):
        row = connection.execute("SELECT * FROM publishing_requests WHERE scope=? AND key=?", (scope, key)).fetchone()
        if row:
            if row["request_sha256"] != encode(request)[1]:
                raise WispError("request_conflict", "This request key already belongs to different publishing content.", status_code=409)
            return _checked_json(row["payload"], row["sha256"])
        return None

    def _save_receipt(self, connection, scope, key, request, response):
        text, checksum = encode(response)
        connection.execute("INSERT INTO publishing_requests VALUES(?,?,?,?,?)", (scope, key, encode(request)[1], text, checksum))

    def _pins(self, pins, *, allow_empty=True):
        if not isinstance(pins, list) or not (0 if allow_empty else 1) <= len(pins) <= MAX_ZINE_POEMS:
            raise WispError("invalid_zine_poems", "Select up to 50 exact saved poem revisions.")
        snapshots, clean = [], []
        for pin in pins:
            if not isinstance(pin, dict) or set(pin) != {"poem_id", "revision"} or type(pin["revision"]) is not int or pin["revision"] < 1:
                raise WispError("invalid_zine_poems", "Every selection needs its exact saved poem and revision.")
            snapshots.append(self.workspace.get_poem_revision(pin["poem_id"], pin["revision"]))
            clean.append(deepcopy(pin))
        return clean, snapshots

    def _definition(self, value, retained=None):
        if not isinstance(value, dict) or set(value) - {"title", "page_size", "poems", "figures", "settings", "editorial"}:
            raise WispError("invalid_zine_definition", "The publishing draft contains unsupported fields.")
        title = value.get("title", "")
        if not isinstance(title, str) or len(title) > 200:
            raise WispError("invalid_name", "Use a zine title of up to 200 characters.")
        layout = normalize_layout({key: value[key] for key in ("page_size", "settings", "editorial") if key in value})
        pins, snapshots = self._pins(value.get("poems", []))
        figure_pins = value.get("figures", [])
        if not isinstance(figure_pins, list) or len(figure_pins) > MAX_FIGURES:
            raise WispError("invalid_zine_figures", "Choose at most eight saved figures.")
        figures = []
        for pin in figure_pins:
            if not isinstance(pin, dict) or set(pin) != {"experiment_id", "figure_id"}:
                raise WispError("invalid_zine_figures", "Choose the exact saved experiment and figure.")
            found = next((f for f in (retained or {}).get("figure_snapshots", []) if f["figure_id"] == pin["figure_id"] and f["experiment_id"] == pin["experiment_id"]), None)
            if found is None:
                if self.figure_resolver is None:
                    raise WispError("publication_figure_unavailable", "The saved research figure is unavailable.", status_code=409)
                found = self.figure_resolver(pin["figure_id"])
            if found.get("experiment_id") != pin["experiment_id"]:
                raise WispError("invalid_zine_figures", "The figure belongs to another experiment.")
            figures.append(validate_figure(found))
        return {"title": title, **layout, "poems": pins, "figures": deepcopy(figure_pins)}, snapshots, figures

    def save(self, kind, request):
        if kind not in KINDS or not isinstance(request, dict):
            raise WispError("invalid_publication_request", "Choose a publishing record to save.")
        record_field = kind + "_id"
        content_field = {"draft": "definition", "collection": "poems", "template": "layout"}[kind]
        if set(request) - ({record_field, "expected_revision", "idempotency_key", "name", content_field, "archived"} | ({"figures"} if kind == "collection" else set())):
            raise WispError("invalid_publication_request", "The save request contains unsupported fields.")
        key = request_key(request.get("idempotency_key"))
        expected = revision(request.get("expected_revision"))
        record_id = request.get(record_field) or KINDS[kind] + "-" + _sha(key.encode())[:32]
        _identifier(record_id, kind)
        scope = kind + ":" + record_id
        title = name(request.get("name"))
        if "archived" in request and type(request["archived"]) is not bool:
            raise WispError("invalid_publication_request", "Archive must be on or off.")
        encode(request)
        self._ensure_schema()
        with self.workspace._read_connection() as connection:
            prior = self._receipt(connection, scope, key, request)
            if prior is not None:
                return prior
        # Resolve immutable source records before the publication write transaction.
        retained = self.get(kind, record_id) if expected else None
        if kind == "draft":
            definition, poems, figures = self._definition(request.get("definition"), retained)
            content = {"definition": definition, "poem_snapshots": poems, "figure_snapshots": figures}
        elif kind == "collection":
            definition, poems, figures = self._definition({"title": "", "poems": request.get("poems"), "figures": request.get("figures", [])}, retained)
            content = {"poems": definition["poems"], "figures": definition["figures"], "poem_snapshots": poems, "figure_snapshots": figures}
        else:
            content = {"layout": normalize_layout(request.get("layout"))}
        with self.workspace._write_connection() as connection:
            prior = self._receipt(connection, scope, key, request)
            if prior is not None:
                return prior
            row = connection.execute("SELECT revision FROM publishing_current WHERE kind=? AND id=?", (kind, record_id)).fetchone()
            current = row[0] if row else 0
            if current != expected:
                raise WispError("revision_conflict", "This publishing record changed. Refresh before saving.", status_code=409, context={"current_revision": current})
            archived = request.get("archived", (retained or {}).get("archived", False))
            rows = connection.execute("SELECT payload,sha256 FROM publishing_revisions JOIN publishing_current USING(kind,id,revision) WHERE kind=? AND id!=?", (kind, record_id))
            active_count, total_count = 0, 0
            for row in rows:
                active_count += not _checked_json(row["payload"], row["sha256"]).get("archived", False)
                total_count += 1
            if current >= 4096 or (not current and total_count >= 4096) or (not archived and active_count >= MAX_STUDIO_RECORDS):
                raise WispError("publication_record_limit", "This workspace reached its publishing record limit. Preserve a backup and use a new workspace.", status_code=413)
            now = _utc_now()
            record = {record_field: record_id, "name": title, "revision": current + 1, "archived": archived,
                      "created_at": retained["created_at"] if retained else now, "updated_at": now, **content}
            text, checksum = encode(record)
            connection.execute("INSERT INTO publishing_revisions VALUES(?,?,?,?,?)", (kind, record_id, current + 1, text, checksum))
            connection.execute("INSERT INTO publishing_current VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET revision=excluded.revision", (kind, record_id, current + 1))
            response = {**record, "snapshot_sha256": checksum}
            self._save_receipt(connection, scope, key, request, response)
            return response

    def archive(self, kind, record_id, request):
        if not isinstance(request, dict) or set(request) != {"expected_revision", "idempotency_key", "archived"} or type(request["archived"]) is not bool:
            raise WispError("invalid_publication_request", "Choose archive or restore for an exact saved revision.")
        current = self.get(kind, record_id, request["expected_revision"])
        field = {"draft": "definition", "collection": "poems", "template": "layout"}[kind]
        payload = {kind + "_id": record_id, "name": current["name"], field: current[field], **request}
        if kind == "collection":
            payload["figures"] = current.get("figures", [])
        return self.save(kind, payload)

    def freeze(self, draft_id, request):
        _identifier(draft_id, "draft")
        if not isinstance(request, dict) or set(request) != {"expected_revision", "idempotency_key"}:
            raise WispError("invalid_publication_request", "Preview the current saved draft revision with a request key.")
        key = request_key(request["idempotency_key"])
        expected = revision(request["expected_revision"])
        self._ensure_schema()
        with self.workspace._write_connection() as connection:
            prior = self._receipt(connection, "freeze:" + draft_id, key, request)
            if prior is not None:
                return prior
            saved = self._get(connection, "draft", draft_id)
            if expected != saved["revision"]:
                raise WispError("revision_conflict", "This draft changed. Save and preview its latest revision.", status_code=409)
            if saved.get("archived"):
                raise WispError("publication_archived", "Restore this draft before making a new preview.", status_code=409)
            draft = saved["definition"]
            if not draft["title"].strip() or not saved["poem_snapshots"]:
                raise WispError("publication_not_ready", "Name the zine and choose at least one saved poem before previewing.")
            definition = {"version": 3, "title": draft["title"], "page_size": draft["page_size"], "template": STUDIO_TEMPLATE_VERSION,
                          "poems": saved["poem_snapshots"], "figures": saved["figure_snapshots"], "settings": draft["settings"], "editorial": draft["editorial"],
                          "draft_reference": {"draft_id": draft_id, "revision": saved["revision"], "snapshot_sha256": saved["snapshot_sha256"]}}
            text, checksum = encode(definition)
            zine_id = "zine-" + _sha((draft_id + ":" + str(expected) + ":" + checksum).encode())[:32]
            existing = connection.execute("SELECT definition_sha256 FROM zine_definitions WHERE id=?", (zine_id,)).fetchone()
            if existing is None:
                connection.execute("INSERT INTO zine_definitions VALUES(?,?,?,?)", (zine_id, text, checksum, _utc_now()))
            elif existing[0] != checksum:
                raise WispError("publication_corrupt", "The frozen edition identity does not match its content.", status_code=409)
            frozen = {"zine_id": zine_id, "definition_sha256": checksum, "draft_reference": definition["draft_reference"]}
            self._save_receipt(connection, "freeze:" + draft_id, key, request, frozen)
            return frozen

    def _preview_root(self):
        root = self.publications._safe_root() / "previews"
        if root.is_symlink() or root.resolve().parent != self.publications.root.resolve():
            raise WispError("publication_path_unsafe", "Preview storage is outside the workspace boundary.", status_code=409)
        return root

    def get_preview(self, zine_id):
        _validate_zine_id(zine_id)
        self._ensure_schema()
        with self.workspace._read_connection() as connection:
            row = connection.execute("SELECT * FROM zine_previews WHERE zine_id=?", (zine_id,)).fetchone()
        if row is None:
            raise WispError("publication_preview_required", "Generate a page preview before exporting this edition.", status_code=404)
        result = _checked_json(row["manifest_json"], row["manifest_sha256"])
        return {**result, "preview_sha256": row["manifest_sha256"]}

    def preview(self, zine_id, definition_sha256, check=lambda: None, progress=lambda *args: None):
        with _RENDER_LOCK:
            record = self.publications.get(zine_id)
            if record["definition_sha256"] != definition_sha256:
                raise WispError("publication_changed", "The saved edition does not match the preview request.", status_code=409)
            with self.workspace._read_connection() as connection:
                assert_not_trashed(connection, "zine", zine_id)
            try:
                prior = self.get_preview(zine_id)
            except WispError as exc:
                if exc.code != "publication_preview_required":
                    raise
            else:
                for info in prior["files"].values():
                    self._preview_file(prior, info["filename"])
                check()
                return prior
            check()
            if record["export"]:
                reader = self.publications.artifact_path(zine_id, "reader").read_bytes()
                imposed = self.publications.artifact_path(zine_id, "print").read_bytes()
                manifest = json.loads(self.publications.artifact_path(zine_id, "manifest").read_text("utf-8"))
            else:
                reader, imposed, manifest = render_publication(record)
            if len(reader) + len(imposed) > MAX_PREVIEW_BYTES:
                raise WispError("publication_preview_too_large", "The preview exceeds 128 MiB. Split the edition.", status_code=413)
            try:
                import pypdfium2 as pdfium
                from importlib.metadata import version
            except ImportError as exc:
                raise WispError("publication_preview_dependency", "The PDF preview engine is unavailable. Install the complete Wisp package.", status_code=503) from exc
            root = self._preview_root()
            root.mkdir(parents=True, exist_ok=True, mode=0o700)
            destination = root / zine_id
            if destination.exists() or destination.is_symlink():
                raise WispError("publication_preview_incomplete", "An unregistered preview exists. Preserve it and save a new draft revision before retrying.", status_code=409)
            staging = Path(tempfile.mkdtemp(prefix=".preview-", dir=root))
            files, pages, total = {}, [], 0
            try:
                def write(filename, data):
                    nonlocal total
                    total += len(data)
                    if total > MAX_PREVIEW_BYTES:
                        raise WispError("publication_preview_too_large", "The preview exceeds 128 MiB. Split the edition.", status_code=413)
                    with (staging / filename).open("xb") as stream:
                        stream.write(data)
                        stream.flush()
                        os.fsync(stream.fileno())
                    files[filename] = {"filename": filename, "sha256": _sha(data), "bytes": len(data)}
                write("reader.pdf", reader)
                write("saddle-stitch.pdf", imposed)
                manifest["files"] = {key: {**files[filename]} for key, filename in (("reader", "reader.pdf"), ("print", "saddle-stitch.pdf"))}
                font_notice = _font_paths()[1].read_bytes()
                write("FONT_LICENSE.txt", font_notice)
                manifest["files"]["font_license"] = files["FONT_LICENSE.txt"]
                write("manifest.json", _json_bytes(manifest))
                document = pdfium.PdfDocument(reader)
                try:
                    if len(document) != manifest["reader_pages"] or len(document) > MAX_ZINE_PAGES:
                        raise WispError("publication_corrupt", "Reader page count does not match the frozen layout.", status_code=409)
                    for index in range(len(document)):
                        check()
                        page = document[index]
                        bitmap = None
                        try:
                            width, height = page.get_size()
                            scale = min(1.5, 1200 / max(width, height))
                            bitmap = page.render(scale=scale)
                            image = bitmap.to_pil()
                            output = io.BytesIO()
                            image.save(output, format="PNG")
                            filename = f"page-{index + 1:04d}.png"
                            write(filename, output.getvalue())
                            pages.append({"number": index + 1, "kind": manifest["pages"][index]["kind"],
                                          "width": image.width, "height": image.height, "sha256": files[filename]["sha256"],
                                          "url": f"/v1/zines/{zine_id}/preview/pages/{index + 1}"})
                            image.close()
                        finally:
                            if bitmap is not None:
                                bitmap.close()
                            page.close()
                        progress("Rendering publication pages", index + 1, len(document))
                finally:
                    document.close()
                preview = {"version": 1, "zine_id": zine_id, "definition_sha256": definition_sha256,
                           "reader_sha256": _sha(reader), "print_sha256": _sha(imposed), "reader_pages": len(pages),
                           "sheets": manifest["sheets"], "page_size": record["page_size"], "pages": pages, "files": files,
                           "ready": True, "renderer": {"pypdfium2": version("pypdfium2"), "scale": "up to 108 dpi; longest edge at most 1200 pixels"}}
                if "draft_reference" in record:
                    preview["draft_reference"] = record["draft_reference"]
                text, checksum = encode(preview)
                check()
                with self.workspace._write_connection() as connection:
                    assert_not_trashed(connection, "zine", zine_id)
                    check()
                    move_into_place(staging, destination)
                    connection.execute("INSERT INTO zine_previews VALUES(?,?,?)", (zine_id, text, checksum))
                return {**preview, "preview_sha256": checksum}
            finally:
                if staging.exists():
                    shutil.rmtree(staging)

    def _preview_file(self, preview, filename):
        if not re.fullmatch(r"(?:page-[0-9]{4}\.png|reader\.pdf|saddle-stitch\.pdf|manifest\.json|FONT_LICENSE\.txt)", filename):
            raise WispError("publication_path_unsafe", "The preview file identifier is invalid.", status_code=409)
        info = preview["files"].get(filename)
        root = self._preview_root()
        path = root / preview["zine_id"] / filename
        if info is None or path.is_symlink() or path.parent.is_symlink() or not path.resolve().is_relative_to(root.resolve()):
            raise WispError("publication_path_unsafe", "The preview file is outside its storage boundary.", status_code=409)
        try:
            content = path.read_bytes()
        except OSError as exc:
            raise WispError("publication_preview_missing", "A preview file is unavailable. Restore its workspace backup.", status_code=409) from exc
        if len(content) != info["bytes"] or _sha(content) != info["sha256"]:
            raise WispError("publication_corrupt", "A preview file failed its integrity check.", status_code=409)
        return path

    def page_path(self, zine_id, number):
        preview = self.get_preview(zine_id)
        if type(number) is not int or not 1 <= number <= preview["reader_pages"]:
            raise WispError("publication_page_not_found", "Choose a page in this preview.", status_code=404)
        return self._preview_file(preview, f"page-{number:04d}.png")

    def page_bytes(self, zine_id, number):
        preview = self.get_preview(zine_id)
        path = self.page_path(zine_id, number)
        content = path.read_bytes()
        if _sha(content) != preview["pages"][number - 1]["sha256"]:
            raise WispError("publication_corrupt", "The preview changed while being opened.", status_code=409)
        return content

    def export(self, zine_id, preview_sha256, check=lambda: None, progress=lambda *args: None):
        with _RENDER_LOCK:
            preview = self.get_preview(zine_id)
            if preview["preview_sha256"] != preview_sha256:
                raise WispError("publication_changed", "This export does not match the reviewed preview.", status_code=409)
            record = self.publications.get(zine_id)
            if record["definition_sha256"] != preview["definition_sha256"]:
                raise WispError("publication_corrupt", "Preview and edition identities disagree.", status_code=409)
            with self.workspace._read_connection() as connection:
                assert_not_trashed(connection, "zine", zine_id)
            if record["export"]:
                for kind in record["export"]["files"]:
                    self.publications.artifact_path(zine_id, kind)
                if record["export"]["files"]["reader"]["sha256"] != preview["reader_sha256"]:
                    raise WispError("publication_corrupt", "The exported reader differs from its preview.", status_code=409)
                return record["export"]
            files = {}
            for kind, filename in (("reader", "reader.pdf"), ("print", "saddle-stitch.pdf"), ("manifest", "manifest.json"), ("font_license", "FONT_LICENSE.txt")):
                check()
                files[kind] = (filename, self._preview_file(preview, filename).read_bytes())
            exported = {"zine_id": zine_id, "reader_pages": preview["reader_pages"], "sheets": preview["sheets"],
                        "page_size": record["page_size"], "preview_sha256": preview_sha256,
                        "files": {kind: {"filename": filename, "bytes": len(data), "sha256": _sha(data)} for kind, (filename, data) in files.items()}}
            text, checksum = encode(exported)
            root = self.publications._safe_root()
            destination = root / zine_id
            if destination.exists() or destination.is_symlink():
                raise WispError("publication_export_incomplete", "An unregistered export exists. Preserve it and save a new edition.", status_code=409)
            staging = Path(tempfile.mkdtemp(prefix=".export-", dir=root))
            try:
                for index, (filename, data) in enumerate(files.values(), 1):
                    check()
                    with (staging / filename).open("xb") as stream:
                        stream.write(data)
                        stream.flush()
                        os.fsync(stream.fileno())
                    progress("Saving reviewed publication", index, len(files))
                with self.workspace._write_connection() as connection:
                    assert_not_trashed(connection, "zine", zine_id)
                    check()
                    move_into_place(staging, destination)
                    connection.execute("INSERT INTO zine_exports VALUES(?,?,?)", (zine_id, text, checksum))
                return exported
            finally:
                if staging.exists():
                    shutil.rmtree(staging)
