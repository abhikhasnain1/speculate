"""Immutable, versioned research snapshots in the existing private data root.

No legacy database is migrated. Each document is atomically published with its
canonical checksum; derived contexts and figure pins never rewrite a run.
"""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import tempfile
import threading
import uuid

from .errors import WispError
from .storage import CacheStore, resolves_to_itself

MAX_SNAPSHOT_BYTES = 128 * 1024 * 1024
MAX_PUBLIC_BYTES = 8 * 1024 * 1024
_ID = re.compile(r"^(experiment|summary|projection|context|contextvector|figure|pin|neighbors|preview|export|probe|comparison|lens|inquirypreview|inquiryexport)-[0-9a-f]{16,64}$")


def canonical(value: object) -> bytes:
    try:
        return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    except (TypeError, ValueError) as exc:
        raise WispError("invalid_experiment", "Research data must contain finite JSON values.") from exc


def digest(value: object) -> str:
    return hashlib.sha256(canonical(value)).hexdigest()


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


class ExperimentStore:
    def __init__(self, root: str | os.PathLike[str]) -> None:
        self.root = CacheStore(root).root / "experiments"
        self._lock = threading.RLock()

    def _path(self, identifier: str) -> Path:
        if not isinstance(identifier, str) or not _ID.fullmatch(identifier):
            raise WispError("invalid_experiment_id", "The research document identifier is invalid.", status_code=422)
        path = self.root / (identifier + ".json")
        if self.root.is_symlink() or path.is_symlink() or not resolves_to_itself(self.root):
            raise WispError("unsafe_experiment_path", "Research documents must remain in private managed storage.", status_code=409)
        return path

    def put_document(self, identifier: str, payload: dict) -> dict:
        raw = canonical(payload)
        if len(raw) > MAX_SNAPSHOT_BYTES:
            raise WispError("experiment_too_large", "This research snapshot exceeds 128 MiB. Select fewer books.", status_code=413)
        envelope = {"schema_version": 1, "sha256": hashlib.sha256(raw).hexdigest(), "payload": payload}
        with self._lock:
            path = self._path(identifier)
            self._validate_document_identity(identifier, payload)
            if path.exists():
                existing = self.get_document(identifier)
                if digest(existing) != envelope["sha256"]:
                    raise WispError("immutable_experiment", "An existing research document cannot be overwritten.", status_code=409)
                return existing
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            # Publish without overwrite, even when a second service/store instance
            # races this one. The temporary file is fully flushed before linking.
            descriptor, temporary = tempfile.mkstemp(prefix=".research-", suffix=".tmp", dir=path.parent)
            try:
                with os.fdopen(descriptor, "wb") as handle:
                    handle.write(canonical(envelope))
                    handle.flush()
                    os.fsync(handle.fileno())
                try:
                    os.link(temporary, path)
                except FileExistsError:
                    existing = self.get_document(identifier)
                    if digest(existing) != envelope["sha256"]:
                        raise WispError("immutable_experiment", "An existing research document cannot be overwritten.", status_code=409)
            finally:
                Path(temporary).unlink(missing_ok=True)
        return deepcopy(payload)

    def get_document(self, identifier: str) -> dict:
        path = self._path(identifier)
        try:
            if path.stat().st_size > MAX_SNAPSHOT_BYTES + 1024:
                raise WispError("experiment_corrupt", "The research document exceeds its supported size.", status_code=409)
            envelope = json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError as exc:
            raise WispError("experiment_not_found", "This research document is unavailable.", status_code=404) from exc
        except (OSError, ValueError, UnicodeError) as exc:
            raise WispError("experiment_corrupt", "This research document could not be read.", status_code=409) from exc
        if (not isinstance(envelope, dict) or type(envelope.get("schema_version")) is not int
                or envelope["schema_version"] != 1):
            raise WispError("experiment_version", "This research document needs a compatible newer engine.", status_code=409)
        payload = envelope.get("payload")
        if not isinstance(payload, dict) or digest(payload) != envelope.get("sha256"):
            raise WispError("experiment_corrupt", "The research document checksum does not match.", status_code=409)
        self._validate_document_identity(identifier, payload)
        return payload

    def create(self, compact: dict, evidence: dict, *, name: str = "Untitled experiment", saved: bool = False) -> dict:
        identifier = "experiment-" + uuid.uuid4().hex
        payload = {**deepcopy(compact), "schema_version": 1, "experiment_id": identifier,
                   "name": self._name(name), "saved": saved, "created_at": now(), "evidence": evidence}
        self.put_document(identifier, payload)
        self._summary(payload)
        return self.get(identifier)

    def get(self, identifier: str, *, evidence: bool = False) -> dict:
        self._require_experiment(identifier)
        payload = self.get_document(identifier)
        result = deepcopy(payload)
        result["experiment_sha256"] = digest(payload)
        if not evidence:
            result.pop("evidence", None)
        inherited = [{**reference, "inherited": True} for reference in payload.get("inherited_figure_refs", [])]
        result["figures"] = list({item["figure_id"]: item for item in inherited + self.figures_for(identifier)}.values())
        if not evidence and len(canonical(result)) > MAX_PUBLIC_BYTES:
            raise WispError("analysis_payload_limit", "The research view exceeds 8 MiB. Its frozen evidence remains saved.", status_code=413)
        return result

    def save(self, identifier: str, name: str, *, selected_passage_ids: list[str] | None = None, view_settings: dict | None = None) -> dict:
        self._require_experiment(identifier)
        original = self.get_document(identifier)
        if selected_passage_ids is not None:
            if (not isinstance(selected_passage_ids, list) or len(selected_passage_ids) > 64
                    or any(not isinstance(item, str) for item in selected_passage_ids)
                    or len(set(selected_passage_ids)) != len(selected_passage_ids)):
                raise WispError("invalid_experiment_selection", "Save up to 64 distinct linked passages.", status_code=422)
            known = {p["passage_id"] for run in original["evidence"]["runs"] for p in run["passages"]}
            if not set(selected_passage_ids) <= known:
                raise WispError("invalid_experiment_selection", "Linked passages must belong to the frozen experiment.", status_code=422)
            original["selected_passage_ids"] = list(selected_passage_ids)
        if view_settings is not None:
            if not isinstance(view_settings, dict) or len(view_settings) > 32 or len(canonical(view_settings)) > 8192:
                raise WispError("invalid_experiment_view", "Saved view settings support 32 fields and at most 8 KiB.", status_code=422)
            self._validate_view_depth(view_settings)
            self._validate_view_settings(view_settings, original)
            original["view_settings"] = deepcopy(view_settings)
        original["inherited_figure_refs"] = self.get(identifier)["figures"]
        if len(original["inherited_figure_refs"]) > 64:
            raise WispError("experiment_figure_limit", "An experiment supports at most 64 figure references.", status_code=422)
        evidence = original.pop("evidence")
        original["parent_experiment_id"] = identifier
        original["origin_experiment_id"] = original.get("origin_experiment_id", identifier)
        original["parent_experiment_sha256"] = digest(self.get_document(identifier))
        result = self.create(original, evidence, name=name, saved=True)
        # Pins refer to their actual source run; retaining that ID is truthful.
        return result

    def list(self, *, limit: int = 100) -> list[dict]:
        if type(limit) is not int or not 1 <= limit <= 100:
            raise WispError("invalid_list_limit", "Research list limits must be 1–100.", status_code=422)
        if not self.root.exists():
            return []
        paths = sorted(self.root.glob("experiment-*.json"), key=lambda path: path.stat().st_mtime_ns, reverse=True)
        result = []
        for path in paths[:limit]:
            try:
                summary_id = "summary-" + path.stem.removeprefix("experiment-")
                try:
                    value = self.get_document(summary_id)
                except WispError as exc:
                    if exc.code != "experiment_not_found":
                        raise
                    # A run interrupted after its atomic publication is retained;
                    # reconstruct only the missing compact sidecar, never the run.
                    value = self._summary(self.get_document(path.stem))
                result.append(value)
            except WispError:
                result.append({"experiment_id": path.stem, "name": "Unavailable research snapshot", "status": "unavailable"})
        return result

    def put_figure(self, figure: dict) -> dict:
        result = self.put_document(figure["figure_id"], figure)
        self.put_document("pin-" + figure["figure_id"].removeprefix("figure-"), {
            key: figure.get(key) for key in ("figure_id", "experiment_id", "kind", "title", "caption", "figure_sha256")})
        return result

    def get_figure(self, figure_id: str) -> dict:
        if not isinstance(figure_id, str) or not figure_id.startswith("figure-"):
            raise WispError("invalid_figure", "Choose a saved research figure.", status_code=422)
        return self.get_document(figure_id)

    def figures_for(self, experiment_id: str) -> list[dict]:
        if not self.root.exists():
            return []
        results = []
        for path in self.root.glob("figure-*.json"):
            try:
                figure = self.get_document("pin-" + path.stem.removeprefix("figure-"))
            except WispError as exc:
                try:
                    figure = self.get_figure(path.stem)
                except WispError:
                    # A corrupt sibling with no verifiable owner must not make
                    # unrelated intact experiments unreadable. Keep its bytes;
                    # direct access still reports its integrity error.
                    continue
                if exc.code == "experiment_not_found":
                    self.put_figure(figure)
                # A damaged existing sidecar is retained for recovery. The
                # verified complete figure still supplies a truthful reference.
            if figure.get("experiment_id") == experiment_id:
                results.append({key: figure.get(key) for key in ("figure_id", "experiment_id", "kind", "title", "caption", "figure_sha256")})
        return sorted(results, key=lambda item: item["figure_id"])

    def _summary(self, payload: dict) -> dict:
        summary = {key: payload[key] for key in ("experiment_id", "name", "created_at", "saved")}
        summary.update(query_count=len(payload.get("queries", [])), passage_count=payload.get("point_count", len(payload.get("passages", []))),
                       experiment_sha256=digest(payload))
        return self.put_document("summary-" + payload["experiment_id"].removeprefix("experiment-"), summary)

    @staticmethod
    def _validate_view_settings(settings: dict, experiment: dict) -> None:
        allowed = {"view", "query_x", "query_y", "model_index", "dimension", "color_field", "filter_field", "filter_value",
                   "selected_passage_id", "book_filter", "book_offset", "column_offset", "disagreement_offset", "sort_by_rank", "camera"}
        if set(settings) - allowed:
            raise WispError("invalid_experiment_view", "Saved view settings contain unsupported fields.", status_code=422)
        for key, high in (("query_x", max(0, len(experiment["queries"]) - 1)), ("query_y", max(0, len(experiment["queries"]) - 1)),
                          ("model_index", len(experiment["runs"]) - 1), ("book_offset", 50_000),
                          ("column_offset", 50_000), ("disagreement_offset", 50_000)):
            if key in settings and (type(settings[key]) is not int or not 0 <= settings[key] <= high):
                raise WispError("invalid_experiment_view", f"Saved {key} must be an integer from 0 to {high}.", status_code=422)
        if "dimension" in settings and (type(settings["dimension"]) is not int or settings["dimension"] not in (2, 3)):
            raise WispError("invalid_experiment_view", "The saved projection dimension must be 2 or 3.", status_code=422)
        if "view" in settings and settings["view"] not in ("compass", "heatmap", "ribbon", "constellation", "disagreement", "telescope", "trail"):
            raise WispError("invalid_experiment_view", "Choose a supported research view.", status_code=422)
        for key in ("color_field", "filter_field", "filter_value", "selected_passage_id", "book_filter"):
            if key in settings and (not isinstance(settings[key], str) or len(settings[key]) > 500):
                raise WispError("invalid_experiment_view", f"Saved {key} must be a string up to 500 characters.", status_code=422)
        if settings.get("selected_passage_id"):
            known = {p["passage_id"] for run in experiment["evidence"]["runs"] for p in run["passages"]}
            if settings["selected_passage_id"] not in known:
                raise WispError("invalid_experiment_view", "The saved view selection must belong to the experiment.", status_code=422)
        if "sort_by_rank" in settings and type(settings["sort_by_rank"]) is not bool:
            raise WispError("invalid_experiment_view", "Saved rank sorting must be a boolean.", status_code=422)
        if "camera" not in settings:
            return
        camera = settings["camera"]
        if not isinstance(camera, dict) or set(camera) - {"yaw", "pitch", "zoom", "pan"}:
            raise WispError("invalid_experiment_view", "The saved camera must contain only yaw, pitch, zoom and pan.", status_code=422)
        for key, low, high in (("yaw", -1_000_000, 1_000_000), ("pitch", -1.5, 1.5), ("zoom", .3, 8)):
            if key in camera and (type(camera[key]) not in (int, float) or not math.isfinite(camera[key]) or not low <= camera[key] <= high):
                raise WispError("invalid_experiment_view", f"Saved camera {key} must be a finite number from {low} to {high}.", status_code=422)
        if "pan" in camera and (not isinstance(camera["pan"], list) or len(camera["pan"]) != 2
                                 or any(type(value) not in (int, float) or not math.isfinite(value) or abs(value) > 1_000_000 for value in camera["pan"])):
            raise WispError("invalid_experiment_view", "Saved camera pan must contain two finite numbers.", status_code=422)

    @staticmethod
    def _validate_document_identity(identifier: str, payload: dict) -> None:
        kind, suffix = identifier.split("-", 1)
        identity_fields = {"experiment": ("experiment_id", identifier), "summary": ("experiment_id", "experiment-" + suffix),
                           "projection": ("cache_key", identifier), "context": ("context_id", identifier),
                           "figure": ("figure_id", identifier), "pin": ("figure_id", "figure-" + suffix),
                           "neighbors": ("cache_key", identifier), "preview": ("preview_id", identifier),
                           "export": ("export_id", identifier), "probe": ("probe_id", identifier),
                           "comparison": ("comparison_id", identifier), "lens": ("lens_id", identifier),
                           "inquirypreview": ("preview_id", identifier), "inquiryexport": ("export_id", identifier)}
        if kind in identity_fields:
            field, expected = identity_fields[kind]
            if payload.get(field) != expected:
                raise WispError("experiment_corrupt", "The research document has a mismatched identity.", status_code=409)
        version_field = {"experiment": "schema_version", "figure": "schema_version", "projection": "algorithm_version"}.get(kind)
        if version_field and (type(payload.get(version_field)) is not int or payload[version_field] != 1):
            raise WispError("experiment_version", "This research payload needs a compatible engine.", status_code=409)

    @staticmethod
    def _validate_view_depth(value: object, depth: int = 0) -> None:
        if depth > 4:
            raise WispError("invalid_experiment_view", "Saved view settings may be nested at most four levels.", status_code=422)
        if isinstance(value, dict):
            if any(not isinstance(key, str) or len(key) > 128 for key in value):
                raise WispError("invalid_experiment_view", "Saved view field names must be short strings.", status_code=422)
            for child in value.values():
                ExperimentStore._validate_view_depth(child, depth + 1)
        elif isinstance(value, list):
            for child in value:
                ExperimentStore._validate_view_depth(child, depth + 1)

    @staticmethod
    def _require_experiment(identifier: str) -> None:
        if not isinstance(identifier, str) or not identifier.startswith("experiment-"):
            raise WispError("invalid_experiment_id", "Choose an experiment identifier.", status_code=422)

    @staticmethod
    def _name(name: str) -> str:
        if not isinstance(name, str) or not name.strip() or len(name) > 160:
            raise WispError("invalid_experiment_name", "Give the experiment a name of 1–160 characters.", status_code=422)
        return name.strip()
