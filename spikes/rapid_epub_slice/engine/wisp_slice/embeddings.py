"""Explicit local embedding profiles and vector validation.

Profiles define task preparation, not just dimensions. No model is downloaded.
The original Nomic identity is retained for existing immutable caches.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import asdict, dataclass
import hashlib
import json
from typing import Any

import numpy as np

from .constants import EMBEDDING_DIMENSION, EMBEDDING_MODEL
from .errors import WispError


@dataclass(frozen=True)
class ModelProfile:
    key: str
    name: str
    dimension: int
    document_prefix: str
    query_prefix: str

    def preparation(self) -> dict[str, object]:
        return {"document_prefix": self.document_prefix, "query_prefix": self.query_prefix,
                "truncate": False, "normalization": "l2", "version": 1}


NOMIC_PROFILE = ModelProfile("nomic", EMBEDDING_MODEL, EMBEDDING_DIMENSION,
                             "search_document: ", "search_query: ")
MXBAI_PROFILE = ModelProfile("mxbai", "mxbai-embed-large:latest", 1024, "",
                             "Represent this sentence for searching relevant passages: ")
MODEL_PROFILES = {profile.key: profile for profile in (NOMIC_PROFILE, MXBAI_PROFILE)}
# Longest prose passage (in characters) each model reads whole; longer ones are split at sentence boundaries first.
# Kept out of ModelProfile on purpose: that dataclass is hashed into the model identity of existing databases.
MAX_PASSAGE_CHARS = {"nomic": 4000, "mxbai": 1200}


# The task prefix of the second vector set a database can be built with (3D), for the models that have one. Nomic's
# "clustering: " prefix asks for vectors that group by what texts are about. Kept out of ModelProfile for the same reason.
CLUSTERING_PREFIX = {"nomic": "clustering: "}


def supports_clustering(provider: object) -> bool:
    """Whether this embedder can make the clustering set: it has a prefix for it and a method that uses it."""
    return bool(getattr(provider, "clustering_prefix", None)) and callable(getattr(provider, "embed_clustering", None))


def max_passage_chars(provider: object) -> int | None:
    profile = getattr(provider, "profile", None)
    return MAX_PASSAGE_CHARS.get(getattr(profile, "key", ""))


def normalized_model_space(model: dict[str, Any]) -> dict[str, Any]:
    """Normalize only the documented legacy Nomic omission, without rewriting it."""
    result = dict(model)
    if "configuration" not in result and result.get("name") == NOMIC_PROFILE.name:
        result["configuration"] = NOMIC_PROFILE.preparation()
    return result


class OllamaEmbedder:
    model_name = EMBEDDING_MODEL
    dimension = EMBEDDING_DIMENSION

    def __init__(self, client: Any | None = None, *, batch_size: int = 32,
                 profile: ModelProfile = NOMIC_PROFILE) -> None:
        if type(batch_size) is not int or not 1 <= batch_size <= 32:
            raise ValueError("Embedding batches must contain 1–32 texts.")
        self.profile = profile
        self.model_name = profile.name
        self.dimension = profile.dimension
        if client is None:
            import ollama

            client = ollama.Client(host="http://127.0.0.1:11434", timeout=120)
        self._client = client
        self.batch_size = batch_size

    def model_identity(self) -> str:
        try:
            response = self._client.list()
        except Exception as exc:
            raise WispError(
                "ollama_unavailable",
                "Ollama is not reachable on the local loopback service.",
                status_code=503,
            ) from exc
        models = _field(response, "models", [])
        for model in models:
            name = str(_field(model, "model", _field(model, "name", "")))
            if name == self.model_name or (name.endswith(":latest") and name == self.model_name):
                digest = str(_field(model, "digest", "")).strip()
                if not digest:
                    raise WispError("model_digest_unavailable", "The local model has no verifiable digest.", status_code=503)
                identity = f"{self.model_name}@{digest}"
                if self.profile != NOMIC_PROFILE:
                    settings = json.dumps(asdict(self.profile), sort_keys=True, separators=(",", ":"))
                    identity += ":prep-" + hashlib.sha256(settings.encode()).hexdigest()[:16]
                return identity
        raise WispError(
            "embedding_model_missing",
            f"The required local embedding model {self.model_name} is not installed.",
            status_code=503,
        )

    def available(self) -> bool:
        try:
            self.model_identity()
            return True
        except WispError:
            return False

    def embed_documents(self, texts: Sequence[str]) -> np.ndarray:
        return self._embed([self.profile.document_prefix + text for text in texts])

    def embed_query(self, probe: str) -> np.ndarray:
        return self._embed([self.profile.query_prefix + probe])[0]

    @property
    def clustering_prefix(self) -> str | None:
        return CLUSTERING_PREFIX.get(self.profile.key)

    def embed_clustering(self, texts: Sequence[str]) -> np.ndarray:
        """The second vector set: the same passages under the model's clustering instruction (map and regions only)."""
        prefix = self.clustering_prefix
        if prefix is None:
            raise WispError("clustering_not_supported", f"{self.model_name} has no clustering instruction.", status_code=422)
        return self._embed([prefix + text for text in texts])

    def configuration(self) -> dict[str, object]:
        return self.profile.preparation()

    def _embed(self, inputs: Sequence[str]) -> np.ndarray:
        if not inputs:
            return np.empty((0, self.dimension), dtype=np.float32)
        self.model_identity()
        rows: list[object] = []
        try:
            for start in range(0, len(inputs), self.batch_size):
                response = self._client.embed(
                    model=self.model_name,
                    input=list(inputs[start : start + self.batch_size]),
                    truncate=False,
                )
                rows.extend(_field(response, "embeddings", []))
        except WispError:
            raise
        except Exception as exc:
            raise embedding_error(exc) from exc
        return validate_and_normalize(rows, expected_rows=len(inputs), expected_dimension=self.dimension)


def embedding_error(exc: Exception) -> WispError:
    """A plain-words error for a failed embedding request. Source text is never put in the message."""
    detail = " ".join(str(exc).split())[:200]
    lowered = detail.casefold()
    if "context length" in lowered or "too long" in lowered or ("exceeds" in lowered and "length" in lowered):
        return WispError("embedding_input_too_long",
                         "A passage is longer than the embedding model can read in one go.", status_code=503)
    if any(word in lowered for word in ("connect", "refused", "timed out", "timeout", "unreachable")) or isinstance(
            exc, (ConnectionError, TimeoutError, OSError)):
        return WispError("embedding_unreachable",
                         "Speculate could not reach Ollama. Check that Ollama is running, then retry.", status_code=503)
    suffix = f" Ollama said: {detail}" if detail else ""
    return WispError("embedding_failed", f"The local embedding request failed.{suffix}", status_code=503)


def validate_and_normalize(
    vectors: object,
    *,
    expected_rows: int,
    expected_dimension: int | None,
) -> np.ndarray:
    try:
        matrix = np.asarray(vectors, dtype=np.float32)
    except (TypeError, ValueError) as exc:
        raise WispError("invalid_embeddings", "The embedding model returned non-numeric vectors.") from exc
    if matrix.ndim != 2 or matrix.shape[0] != expected_rows or matrix.shape[1] == 0:
        raise WispError("invalid_embeddings", "The embedding model returned an unexpected vector shape.")
    if expected_dimension is not None and matrix.shape[1] != expected_dimension:
        raise WispError(
            "invalid_embeddings",
            "The embedding model returned a dimension that does not match the configured model.",
            context={"expected_dimension": expected_dimension, "actual_dimension": int(matrix.shape[1])},
        )
    if not np.isfinite(matrix).all():
        raise WispError("invalid_embeddings", "The embedding model returned non-finite vector values.")
    # Float32 squaring can overflow for otherwise finite provider output and
    # silently normalize it to zeros. Compute magnitudes in float64 instead.
    norms = np.linalg.norm(matrix.astype(np.float64), axis=1, keepdims=True)
    if np.any(norms <= np.finfo(np.float32).eps):
        raise WispError("invalid_embeddings", "The embedding model returned a zero-length vector.")
    return np.ascontiguousarray(matrix / norms, dtype=np.float32)


def _field(value: object, name: str, default: object) -> object:
    if isinstance(value, dict):
        return value.get(name, default)
    return getattr(value, name, default)
