"""The service-level face of project export and import: validates requests and runs the work as background jobs."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from .archive import EXTENSION, Exporter
from .archive_import import ArchiveReader, Importer, preview
from .archive_jobs import ArchiveJobs
from .util import err, reject_unknown


def _path(value: Any, *, must_exist: bool) -> Path:
    if not isinstance(value, str) or not value.strip():
        raise err("invalid_path", f"Give the full path of a {EXTENSION} file.", 400)
    p = Path(value)
    if not p.is_absolute():
        raise err("invalid_path", f"Give the full path of a {EXTENSION} file.", 400)
    if p.suffix.casefold() != EXTENSION:
        raise err("invalid_path", f"A Speculate project file ends in {EXTENSION}.", 400, path=value)
    if must_exist and not p.is_file():
        raise err("archive_not_found", "That project file does not exist.", 404, path=value)
    return p


class ProjectArchives:
    def __init__(self, service: Any) -> None:
        self.service = service
        self.jobs = ArchiveJobs()

    def export_plan(self, project_id: str) -> dict:
        return Exporter(self.service).plan(project_id)

    def start_export(self, payload: dict) -> dict:
        reject_unknown(payload, {"project_id", "path", "include_book_files", "include_theme_words"})
        project_id = payload.get("project_id")
        if not isinstance(project_id, str):
            raise err("invalid_request", "project_id is required.", 422, field="project_id")
        include = payload.get("include_book_files", True)
        if not isinstance(include, bool):
            raise err("invalid_request", "include_book_files must be true or false.", 422, field="include_book_files")
        words = payload.get("include_theme_words", True)
        if not isinstance(words, bool):
            raise err("invalid_request", "include_theme_words must be true or false.", 422, field="include_theme_words")
        target = _path(payload.get("path"), must_exist=False)
        root = Path(self.service.root).resolve()
        resolved = target.resolve()
        if resolved == root or root in resolved.parents:
            raise err("export_inside_data", "Choose a location outside Speculate's own data folder.", 400)
        if not target.parent.is_dir():
            raise err("export_folder_missing", "The folder for the export does not exist.", 400, path=str(target.parent))
        project = self.service.library.get_project(project_id)
        exporter = Exporter(self.service)
        return self.jobs.submit("export_project", project["name"],
                                lambda check, progress: exporter.export(project_id, target, include, check, progress, words))

    def inspect(self, payload: dict) -> dict:
        reject_unknown(payload, {"path"})
        return preview(self.service, _path(payload.get("path"), must_exist=True))

    def start_import(self, payload: dict) -> dict:
        reject_unknown(payload, {"path"})
        path = _path(payload.get("path"), must_exist=True)
        # Open it now so a file that is not a project, or is too new, is refused at once rather than inside a job.
        ArchiveReader(path).close()
        importer = Importer(self.service)
        return self.jobs.submit("import_project", path.stem, lambda check, progress: importer.run(path, check, progress))

    def close(self) -> None:
        self.jobs.close()
