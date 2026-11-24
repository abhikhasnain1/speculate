"""Durable preparation of reviewed source selections on the shared worker."""
from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Annotated

from pydantic import ConfigDict, Field

from .candidate_store import encode, request_key
from .constants import MAX_ARCHIVE_BYTES, POLICY_VERSION
from .errors import WispError
from .library_service import GroupIndexRequest, RequestModel
from .sources import SafeSourceReader, SUPPORTED_SOURCE_SUFFIXES, MAX_TEXT_SOURCE_BYTES, MAX_PDF_SOURCE_BYTES

MAX_GROUP_SOURCE_BYTES = 1024 * 1024 * 1024


class BookIndexJob(RequestModel):
    path: Annotated[str, Field(min_length=1, max_length=32768)]
    selected_section_ids: Annotated[list[Annotated[str, Field(min_length=1, max_length=120)]], Field(min_length=1, max_length=10000)]
    expected_inspection_id: Annotated[str, Field(pattern=r"^inspection-[0-9a-f]{20}$")]
    sentences_per_chunk: Annotated[int, Field(strict=True, ge=0, le=50)] = 0
    model_key: Annotated[str, Field(min_length=1, max_length=64)] | None = None
    idempotency_key: Annotated[str, Field(min_length=1, max_length=120)]


class GroupIndexJob(GroupIndexRequest):
    model_config = ConfigDict(extra="forbid")
    model_key: Annotated[str, Field(min_length=1, max_length=64)] | None = None
    idempotency_key: Annotated[str, Field(min_length=1, max_length=120)]


class IndexingJobs:
    def __init__(self, engine, library):
        self.engine, self.library = engine, library

    @staticmethod
    def _source(path, inspection_id):
        path = Path(path).expanduser()
        suffix = path.suffix.casefold()
        if suffix not in SUPPORTED_SOURCE_SUFFIXES:
            raise WispError("unsupported_source", "Choose the EPUB, TXT or text-bearing PDF you reviewed.", status_code=422)
        maximum = {".epub": MAX_ARCHIVE_BYTES, ".txt": MAX_TEXT_SOURCE_BYTES, ".pdf": MAX_PDF_SOURCE_BYTES}[suffix]
        digest, count = hashlib.sha256(), 0
        try:
            if path.is_symlink() or not path.is_file():
                raise WispError("source_missing", "The reviewed source is unavailable. Choose its regular local file again.", status_code=404)
            if path.stat().st_size > maximum:
                raise WispError("source_too_large", f"The source exceeds its {maximum // (1024 * 1024)} MiB limit.", status_code=413)
            with path.open("rb") as stream:
                while chunk := stream.read(1024 * 1024):
                    count += len(chunk)
                    if count > maximum:
                        raise WispError("source_too_large", "The source exceeds its supported size limit.", status_code=413)
                    digest.update(chunk)
        except OSError as exc:
            raise WispError("source_unreadable", "The reviewed source could not be read. Choose an available local file.", status_code=409) from exc
        checksum = digest.hexdigest()
        # EPUB inspection IDs retain their original source-byte identity. New
        # adapters also pin extraction settings and exact extracted text.
        extraction = None
        expected_id = "inspection-" + checksum[:20]
        if suffix != ".epub":
            book = SafeSourceReader().inspect(path)
            if book.content_sha256 != checksum:
                raise WispError("source_changed", "The source changed while checking review. Review it again.", status_code=409)
            expected_id, extraction = book.inspection_id, book.extraction
        if inspection_id != expected_id:
            raise WispError("inspection_changed", "A source changed after review. Review its sections again.", status_code=409)
        return {"content_sha256": checksum, "byte_count": count, **({"extraction": extraction, "format": suffix[1:]} if extraction else {})}

    def _model(self, payload):
        engine = self.engine._for_model_key(payload["model_key"]) if payload.get("model_key") is not None else self.engine
        provider = engine.embedder
        return {"model": {"name": provider.model_name, "identity": str(provider.model_identity()),
                          "dimension": provider.dimension, "configuration": engine.provider_configuration(provider)},
                "sentence_model_identity": engine._sentence_model_identity(), "policy_version": POLICY_VERSION}

    def book_fingerprint(self, payload):
        return {**self._model(payload), "source": self._source(payload["path"], payload["expected_inspection_id"])}

    def _group(self, payload):
        resolved = self.library.resolve_group(payload["group_id"])
        group = resolved["group"]
        ids = [source["source_id"] for source in payload["sources"]]
        if group["entity_type"] != "book":
            raise WispError("invalid_group_type", "Only book groups can be prepared.", status_code=422)
        if (group["revision"] != payload["expected_revision"] or resolved["missing_member_ids"]
                or set(resolved["member_ids"]) != set(ids) or len(ids) != len(set(ids))):
            raise WispError("group_changed", "Group membership changed. Review every current member before preparing it.", status_code=409)
        return group

    def group_fingerprint(self, payload):
        group = self._group(payload)
        sources, byte_count = [], 0
        for request in payload["sources"]:
            path = self.library.source_path(request["source_id"], verify=False)
            source = self.library._get("source", request["source_id"])
            fingerprint = self._source(path, request["expected_inspection_id"])
            if fingerprint["content_sha256"] != source["content_sha256"]:
                raise WispError("source_changed", "A managed source changed. Refresh and review the book again.", status_code=409)
            byte_count += fingerprint["byte_count"]
            if byte_count > MAX_GROUP_SOURCE_BYTES:
                raise WispError("index_limit", "Prepare groups containing at most 1 GiB of source files. Choose a smaller group.", status_code=413)
            sources.append({"source_id": request["source_id"], "source_revision": source["revision"],
                            "source_snapshot_sha256": encode(source)[1], **fingerprint})
        return {**self._model(payload), "group_snapshot_sha256": encode(group)[1], "sources": sources}

    def book(self, payload, check, progress):
        baseline = self.book_fingerprint(payload)
        check()
        self._readiness(payload, check, progress)
        result = self.engine.index_book(payload["path"], payload["selected_section_ids"], payload["expected_inspection_id"],
            sentences_per_chunk=payload["sentences_per_chunk"], model_key=payload.get("model_key"), check_cancel=check, progress=progress)
        check()
        if self.book_fingerprint(payload) != baseline:
            raise WispError("job_inputs_changed", "A source or model changed during preparation. Review the current inputs and start again.", status_code=409)
        return result

    def group(self, payload, check, progress):
        baseline = self.group_fingerprint(payload)
        group = self._group(payload)
        check()
        self._readiness(payload, check, progress)
        result = self.engine.index_sources(self.library, payload["sources"], payload["sentences_per_chunk"],
            model_key=payload.get("model_key"), check_cancel=check, progress=progress)
        check()
        if self.group_fingerprint(payload) != baseline:
            raise WispError("job_inputs_changed", "Group membership, source details or a model changed during preparation. Review the current group and start again.", status_code=409)
        result["group"] = group
        return result

    def _readiness(self, payload, check, progress):
        from .exploration_service import model_readiness
        model_readiness(self.engine, {"model_key": payload.get("model_key") or "nomic"}, check, progress)


def register_indexing_jobs(app):
    jobs = app.state.analysis_service
    preparation = IndexingJobs(app.state.engine, app.state.library_store)
    jobs.register_job_handler("book_index", preparation.book, fingerprint=preparation.book_fingerprint)
    jobs.register_job_handler("group_index", preparation.group, fingerprint=preparation.group_fingerprint)
    app.state.indexing_jobs = preparation

    @app.post("/v1/books/index/jobs", status_code=202)
    def index_book(request: BookIndexJob):
        payload = request.model_dump()
        request_key(payload["idempotency_key"])
        encode(payload)
        return jobs.submit_operation("book_index", payload)

    @app.post("/v1/library/groups/{group_id}/index/jobs", status_code=202)
    def index_group(group_id: str, request: GroupIndexJob):
        payload = {**request.model_dump(), "group_id": group_id}
        request_key(payload["idempotency_key"])
        encode(payload)
        for source in payload["sources"]:
            if (not source["source_id"] or len(source["source_id"]) > 64
                    or len(source["expected_inspection_id"]) > 64
                    or any(not section or len(section) > 120 for section in source["selected_section_ids"])):
                raise WispError("invalid_library_selection", "Choose valid reviewed books and section identifiers.", status_code=422)
        return jobs.submit_operation("group_index", payload)
