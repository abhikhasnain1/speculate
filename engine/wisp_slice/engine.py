"""Application service for inspect, index, and exact per-book retrieval."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import numpy as np

from .constants import (
    MAX_SENTENCES_PER_CHUNK,
    MAX_TOP_K,
    POLICY_VERSION,
    POS_MODEL,
)
from .embeddings import OllamaEmbedder, MODEL_PROFILES, NOMIC_PROFILE, normalized_model_space, validate_and_normalize
from .epub import SafeEpubReader, build_embedding_chunks, count_words
from .sources import SafeSourceReader, ParsedSourceBook, inspection_preview, retain_extraction
from .errors import WispError
from .pos import SpacyCandidateExtractor
from .storage import CacheStore


class WispEngine:
    def __init__(
        self,
        *,
        reader: SafeEpubReader | None = None,
        embedder: Any | None = None,
        pos_extractor: Any | None = None,
        store: CacheStore | None = None,
        model_providers: dict[str, Any] | None = None,
    ) -> None:
        self.reader = reader or SafeSourceReader()
        self.embedder = embedder or OllamaEmbedder()
        self.pos_extractor = pos_extractor or SpacyCandidateExtractor()
        self.store = store or CacheStore()
        self.model_providers = dict(model_providers) if model_providers is not None else (
            {key: (self.embedder if key == "nomic" else OllamaEmbedder(profile=profile))
             for key, profile in MODEL_PROFILES.items()} if embedder is None else {"nomic": self.embedder}
        )

    def provider_for_model(self, model: dict[str, Any]) -> Any:
        """Resolve a model's exact space; equal dimensions never imply compatibility."""
        candidates = [provider for provider in self.model_providers.values()
                      if str(getattr(provider, "model_name", "")) == model.get("name")
                      and int(getattr(provider, "dimension", 0)) == model.get("dimension")]
        for provider in candidates:
            configuration = self.provider_configuration(provider)
            stored = model.get("configuration")
            if stored is not None and stored != configuration:
                continue
            if stored is None and model.get("name") != NOMIC_PROFILE.name:
                continue
            if str(provider.model_identity()) == model.get("identity"):
                return provider
        raise WispError("model_identity_changed", "This index needs its exact configured model build and task preparation.", status_code=409)

    @staticmethod
    def provider_configuration(provider: Any) -> dict[str, Any]:
        method = getattr(provider, "configuration", None)
        if callable(method):
            return method()
        if getattr(provider, "model_name", None) == NOMIC_PROFILE.name:
            return NOMIC_PROFILE.preparation()
        return {"document_prefix": "", "query_prefix": "", "truncate": False,
                "normalization": "l2", "version": 1}

    def model_catalog(self) -> dict[str, Any]:
        rows = []
        for key, provider in self.model_providers.items():
            row = {"key": key, "name": provider.model_name, "dimension": provider.dimension,
                   **self.provider_configuration(provider)}
            try:
                row.update(identity=str(provider.model_identity()), available=True)
            except WispError as exc:
                row.update(identity=None, available=False, error=exc.as_detail())
            rows.append(row)
        return {"models": rows}

    def _for_model_key(self, model_key: str) -> WispEngine:
        if model_key not in self.model_providers:
            raise WispError("model_not_configured", "Choose a configured local model.", status_code=422)
        return WispEngine(reader=self.reader, embedder=self.model_providers[model_key],
                          pos_extractor=self.pos_extractor, store=self.store,
                          model_providers=self.model_providers)

    def reindex_passages(self, book_ids: list[str], model_key: str, *,
                         check_cancel=None, progress=None) -> dict[str, Any]:
        """Embed the very same frozen chunks in another space; never reinterpret text."""
        from copy import deepcopy

        if not isinstance(book_ids, list) or not 1 <= len(book_ids) <= 32 or len(set(book_ids)) != len(book_ids):
            raise WispError("invalid_library_selection", "Choose 1–32 distinct indexes.", status_code=422)
        provider = self._for_model_key(model_key).embedder
        identity = str(provider.model_identity())
        configuration = self.provider_configuration(provider)
        # Preflight summaries before loading large matrices. Reindex needs text,
        # not the original vector matrix, but the legacy store loads both.
        summaries = [self.store.get_book_summary(book_id) for book_id in book_ids]
        total = sum(int(row.get("chunk_count", row.get("paragraph_count", 0))) for row in summaries)
        if total > 100_000:
            raise WispError("analysis_limit", "Build comparison indexes in selections of at most 100,000 passages.", status_code=413)
        source_bytes = sum(int(row.get("chunk_count", row.get("paragraph_count", 0)))
                           * int(row.get("model", {}).get("dimension", 0)) * 4 for row in summaries)
        if max(source_bytes, total * int(provider.dimension) * 4) > 256 * 1024 * 1024:
            raise WispError("analysis_limit", "Build comparison indexes in batches using at most 256 MiB per model.", status_code=413)
        selected = []
        for book_id in book_ids:
            if check_cancel:
                check_cancel()
            checksums = self.store.artifact_checksums(book_id)
            cached = self.store.load(book_id)
            if self.store.artifact_checksums(book_id) != checksums:
                raise WispError("cache_changed", "A source index changed while comparison inputs were loading.", status_code=409)
            selected.append((book_id, cached, checksums))
        total = sum(len(cached.paragraphs) for _, cached, _ in selected)
        if total > 100_000 or sum(cached.vectors.nbytes for _, cached, _ in selected) > 256 * 1024 * 1024:
            raise WispError("analysis_limit", "Comparison input is limited to 100,000 passages and 256 MiB of source vectors.", status_code=413)
        completed, books = 0, []
        for source_id, cached, checksums in selected:
            if check_cancel:
                check_cancel()
            frozen = {"source_index": source_id, "checksums": checksums, "identity": identity,
                      "dimension": provider.dimension, "configuration": configuration, "version": 1}
            key = hashlib.sha256(json.dumps(frozen, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
            book_id = self.store.book_id_for(key)
            if not self.store.exists(book_id):
                batches = []
                for start in range(0, len(cached.paragraphs), 32):
                    if check_cancel:
                        check_cancel()
                    texts = [str(row["text"]) for row in cached.paragraphs[start:start + 32]]
                    batches.append(validate_and_normalize(provider.embed_documents(texts),
                                   expected_rows=len(texts), expected_dimension=provider.dimension))
                    completed += len(texts)
                    if progress:
                        progress(completed, total)
                if str(provider.model_identity()) != identity:
                    raise WispError("model_identity_changed", "The model changed during comparison indexing. Retry with a stable build.", status_code=409)
                if self.store.artifact_checksums(source_id) != checksums:
                    raise WispError("cache_changed", "The reference index changed during comparison indexing.", status_code=409)
                metadata = deepcopy(cached.metadata)
                metadata.update(book_id=book_id, comparison_origin=frozen,
                                model={"name": provider.model_name, "identity": identity,
                                       "dimension": provider.dimension, "configuration": configuration})
                if check_cancel:
                    check_cancel()
                matrix = np.concatenate(batches)
                metadata["comparison_vector_sha256"] = hashlib.sha256(matrix.tobytes()).hexdigest()
                self.store.save(book_id, metadata, deepcopy(cached.paragraphs), matrix)
            else:
                existing = self.store.load(book_id)
                if (existing.paragraphs != cached.paragraphs
                        or existing.metadata.get("comparison_origin") != frozen
                        or existing.metadata.get("comparison_vector_sha256") != hashlib.sha256(existing.vectors.tobytes()).hexdigest()):
                    raise WispError("cache_corrupt", "The saved comparison index failed verification; existing data was preserved.", status_code=409)
                completed += len(cached.paragraphs)
                if progress:
                    progress(completed, total)
            books.append(self.store.get_book_summary(book_id))
        return {"books": books, "model": {"name": provider.model_name, "identity": identity,
                "dimension": provider.dimension, "configuration": configuration}}

    def health(self) -> dict[str, object]:
        model_available = bool(self.embedder.available())
        pos_available = bool(self.pos_extractor.available())
        return {
            "status": "ready" if model_available and pos_available else "degraded",
            "service": "wisp-rapid-epub-engine",
            "policy_version": POLICY_VERSION,
            "model": {"name": self.embedder.model_name, "available": model_available},
            "pos": {"model": POS_MODEL, "available": pos_available},
            "retrieval": {"top_k_min": 1, "top_k_max": MAX_TOP_K, "default": 5},
            "chunking": {
                "default": "paragraph",
                "sentences_per_chunk_min": 0,
                "sentences_per_chunk_max": MAX_SENTENCES_PER_CHUNK,
            },
        }

    def inspect_book(self, path: str) -> dict[str, object]:
        book = self.reader.inspect(path)
        self._source_details(book)
        retain_extraction(self.store.root, book)
        result = {
            "book": book.public_book(),
            "sections": [section.to_public() for section in book.sections],
            "warnings": book.warnings,
        }
        if preview := inspection_preview(book):
            result["preview"] = preview
        return result

    def _source_details(self, book):
        # Imported TXT/PDF filenames are content-addressed, so prefer the
        # editable catalog title rather than exposing that storage filename.
        if not isinstance(book, ParsedSourceBook):
            return
        from .library import LibraryStore
        try:
            source = LibraryStore(self.store.root).get_source("source-" + book.content_sha256[:24])
        except WispError as exc:
            if exc.status_code != 404:
                raise
        else:
            book.title, book.authors = source["title"], source["authors"]

    def tag_poem(self, text: str, occurrences: list[dict[str, int]]) -> dict[str, object]:
        # Poem analysis is transient and requires neither embeddings nor book data.
        return self.pos_extractor.tag_poem(text, occurrences)

    def index_sources(self, library: Any, source_requests: list[dict[str, Any]],
                      sentences_per_chunk: int = 0, model_key: str | None = None, *,
                      check_cancel=None, progress=None) -> dict[str, object]:
        """Preflight every reviewed source before doing any group embedding.

        Partial successful working indexes remain recoverable if a provider later
        fails. This method never promotes a named saved embedding collection.
        """
        from .library import MAX_COLLECTION_BOOKS

        if model_key is not None:
            return self._for_model_key(model_key).index_sources(library, source_requests, sentences_per_chunk,
                check_cancel=check_cancel, progress=progress)

        if not isinstance(source_requests, list) or not 1 <= len(source_requests) <= MAX_COLLECTION_BOOKS:
            raise WispError("invalid_library_selection", f"Choose 1–{MAX_COLLECTION_BOOKS} reviewed source books.")
        if type(sentences_per_chunk) is not int or not 0 <= sentences_per_chunk <= MAX_SENTENCES_PER_CHUNK:
            raise WispError("invalid_sentence_window", f"Sentence chunk size must be between 0 and {MAX_SENTENCES_PER_CHUNK}.", status_code=422)
        prepared = []
        seen = set()
        for request in source_requests:
            if check_cancel:
                check_cancel()
            if not isinstance(request, dict):
                raise WispError("invalid_library_selection", "Each source must include its reviewed section selection.")
            source_id = request.get("source_id")
            if not isinstance(source_id, str) or source_id in seen:
                raise WispError("duplicate_source", "Each source book must appear once in a group embedding.")
            seen.add(source_id)
            source_path = library.source_path(source_id)
            book = self.reader.inspect(str(source_path))
            if book.inspection_id != request.get("expected_inspection_id"):
                raise WispError("inspection_changed", "A source changed after review. Review the whole selection again.", status_code=409)
            selected = request.get("selected_section_ids")
            if not isinstance(selected, list) or any(not isinstance(section, str) for section in selected):
                raise WispError("invalid_library_selection", "Each book needs a valid reviewed section list.")
            book.selected_paragraphs(selected)
            prepared.append((source_id, str(source_path), selected, book.inspection_id, library.get_source(source_id)))
        books = []
        source_snapshots = []
        for position, (source_id, source_path, selected, inspection_id, source_snapshot) in enumerate(prepared):
            def book_progress(stage, completed, total):
                if progress:
                    progress(f"book {position + 1} of {len(prepared)}: {stage}", completed, total)
            options = {"check_cancel": check_cancel, "progress": book_progress} if check_cancel or progress else {}
            result = self.index_book(source_path, selected, inspection_id, sentences_per_chunk, **options)
            books.append({**result["book"], "source_id": source_id,
                          "title": source_snapshot["title"], "authors": source_snapshot["authors"]})
            source_snapshots.append(source_snapshot)
        return {"books": books, "source_snapshots": source_snapshots, "saved": False,
                "sentences_per_chunk": sentences_per_chunk}

    def index_book(
        self,
        path: str,
        selected_section_ids: list[str],
        expected_inspection_id: str,
        sentences_per_chunk: int = 0,
        model_key: str | None = None,
        *, check_cancel=None, progress=None,
    ) -> dict[str, object]:
        if model_key is not None:
            return self._for_model_key(model_key).index_book(path, selected_section_ids,
                expected_inspection_id, sentences_per_chunk=sentences_per_chunk,
                check_cancel=check_cancel, progress=progress)
        if check_cancel:
            check_cancel()
        if progress:
            progress("checking reviewed source", 0, 1)
        if (
            type(sentences_per_chunk) is not int
            or not 0 <= sentences_per_chunk <= MAX_SENTENCES_PER_CHUNK
        ):
            raise WispError(
                "invalid_sentence_window",
                f"Sentence chunk size must be between 0 and {MAX_SENTENCES_PER_CHUNK}.",
                status_code=422,
            )
        book = self.reader.inspect(path)
        if book.inspection_id != expected_inspection_id:
            raise WispError(
                "inspection_changed",
                "The source or extraction policy changed after inspection. Review it again before preparation.",
                status_code=409,
            )
        requested = set(selected_section_ids)
        known = {section.id for section in book.sections}
        unknown = sorted(requested - known)
        if unknown:
            raise WispError(
                "unknown_section",
                "One or more selected sections do not belong to this book inspection.",
                context={"section_ids": unknown},
            )
        canonical_selection = [section.id for section in book.sections if section.id in requested]
        # This performs unknown/empty validation before any embedding call.
        paragraphs = book.selected_paragraphs(canonical_selection)
        self._source_details(book)
        retain_extraction(self.store.root, book)
        model_identity = str(self.embedder.model_identity())
        model_configuration = self.provider_configuration(self.embedder)
        sentence_model_identity = self._sentence_model_identity()
        identity_payload = json.dumps(
            {
                "content_sha256": book.content_sha256,
                "selected_section_ids": canonical_selection,
                "policy_version": POLICY_VERSION,
                "model_identity": model_identity,
                "sentences_per_chunk": sentences_per_chunk,
                "sentence_model_identity": sentence_model_identity,
                **({"extraction": book.extraction, "format": book.source_format}
                   if isinstance(book, ParsedSourceBook) else {}),
                **({"model_configuration": self.provider_configuration(self.embedder),
                    "model_dimension": self.embedder.dimension}
                   if (self.embedder.model_name != NOMIC_PROFILE.name
                       or self.provider_configuration(self.embedder) != NOMIC_PROFILE.preparation()) else {}),
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        cache_identity = hashlib.sha256(identity_payload.encode("utf-8")).hexdigest()
        book_id = self.store.book_id_for(cache_identity)
        cache_hit = self.store.exists(book_id)
        # Background attempts reconstruct exact chunks before accepting a
        # completed-book checkpoint. No partial vector batch is published.
        verified_chunks = None
        if check_cancel:
            source_texts = [paragraph.text for paragraph in paragraphs]
            boundaries = []
            for start in range(0, len(source_texts), 64):
                check_cancel()
                boundaries.extend(self._sentence_boundaries(source_texts[start:start + 64]))
                if progress:
                    progress("reading sentence boundaries", min(start + 64, len(source_texts)), len(source_texts))
            verified_chunks = build_embedding_chunks(paragraphs, boundaries, sentences_per_chunk)
            if len(verified_chunks) > 100_000 or len(verified_chunks) * int(self.embedder.dimension) * 4 > 256 * 1024 * 1024:
                raise WispError("index_limit", "Prepare at most 100,000 passages and 256 MiB of vectors per book. Choose fewer sections.", status_code=413)
        if cache_hit:
            if check_cancel:
                self.store.get_book_summary(book_id)
                directory = self.store.root / "books" / book_id
                if (directory / "vectors.npy").stat().st_size > 256 * 1024 * 1024 + 4096 or (directory / "paragraphs.json").stat().st_size > 128 * 1024 * 1024:
                    raise WispError("index_limit", "The saved index exceeds the supported size. Existing files were preserved.", status_code=413)
                checksums = self.store.artifact_checksums(book_id)
            cached = self.store.load(book_id)
            if check_cancel:
                expected_model = {"name": self.embedder.model_name, "identity": model_identity,
                                  "dimension": self.embedder.dimension, "configuration": model_configuration}
                if (self.store.artifact_checksums(book_id) != checksums
                        or cached.paragraphs != [chunk.to_cache() for chunk in verified_chunks]
                        or normalized_model_space(cached.metadata.get("model", {})) != expected_model
                        or cached.metadata.get("content_sha256") != book.content_sha256
                        or cached.metadata.get("selected_section_ids") != canonical_selection
                        or cached.metadata.get("policy_version") != POLICY_VERSION
                        or cached.metadata.get("chunking", {}).get("sentence_model_identity") != sentence_model_identity
                        or cached.vectors.shape[1] != self.embedder.dimension):
                    raise WispError("cache_changed", "A completed book index no longer matches its reviewed source and model. Existing files were preserved.", status_code=409)
                vector_sha = cached.metadata.get("index_vector_sha256")
                if vector_sha is not None and vector_sha != hashlib.sha256(cached.vectors.tobytes()).hexdigest():
                    raise WispError("cache_corrupt", "A completed book index failed vector verification. Existing files were preserved.", status_code=409)
            cached_texts = [str(chunk.get("text", "")) for chunk in cached.paragraphs]
            paragraph_count = int(cached.metadata.get("paragraph_count", len(paragraphs)))
            chunk_count = int(cached.metadata.get("chunk_count", len(cached.paragraphs)))
            word_count = int(cached.metadata["word_count"]) if "word_count" in cached.metadata else sum(
                int(chunk["word_count"]) if "word_count" in chunk else count_words(text)
                for chunk, text in zip(cached.paragraphs, cached_texts, strict=True)
            )
            if "sentence_count" in cached.metadata:
                sentence_count = int(cached.metadata["sentence_count"])
            elif all("sentence_count" in chunk for chunk in cached.paragraphs):
                sentence_count = sum(int(chunk["sentence_count"]) for chunk in cached.paragraphs)
            else:
                sentence_count = sum(
                    len(boundaries) for boundaries in self._sentence_boundaries(cached_texts)
                )
        else:
            source_texts = [paragraph.text for paragraph in paragraphs]
            sentence_boundaries = self._sentence_boundaries(source_texts) if verified_chunks is None else None
            if self._sentence_model_identity() != sentence_model_identity:
                raise WispError(
                    "sentence_model_changed",
                    "The sentence-analysis model changed while the book was being indexed. Run indexing again.",
                    status_code=409,
                )
            chunks = verified_chunks if verified_chunks is not None else build_embedding_chunks(
                paragraphs,
                sentence_boundaries,
                sentences_per_chunk,
            )
            texts = [chunk.text for chunk in chunks]
            if check_cancel:
                batches = []
                for start in range(0, len(texts), 32):
                    check_cancel()
                    batch = texts[start:start + 32]
                    batches.append(validate_and_normalize(self.embedder.embed_documents(batch),
                        expected_rows=len(batch), expected_dimension=self.embedder.dimension))
                    if progress:
                        progress("embedding passages", min(start + 32, len(texts)), len(texts))
                vectors = np.concatenate(batches)
            else:
                vectors = np.asarray(self.embedder.embed_documents(texts), dtype=np.float32)
            dimension = int(getattr(self.embedder, "dimension", vectors.shape[1] if vectors.ndim == 2 else 0))
            vectors = validate_and_normalize(
                vectors,
                expected_rows=len(chunks),
                expected_dimension=dimension or None,
            )
            if str(self.embedder.model_identity()) != model_identity or self.provider_configuration(self.embedder) != model_configuration:
                raise WispError(
                    "model_identity_changed",
                    "The embedding model changed while the book was being indexed. Run indexing again.",
                    status_code=409,
                )
            cached_paragraphs = [chunk.to_cache() for chunk in chunks]
            paragraph_count = len(paragraphs)
            chunk_count = len(chunks)
            word_count = sum(chunk.word_count for chunk in chunks)
            sentence_count = sum(chunk.sentence_count for chunk in chunks)
            metadata: dict[str, object] = {
                "book_id": book_id,
                "content_sha256": book.content_sha256,
                "title": book.title,
                "authors": book.authors,
                "language": book.language,
                "epub_version": book.epub_version,
                **({"format": book.source_format, "extraction": book.extraction,
                    "extraction_id": book.extraction["extraction_id"], "source_id": book.document["source_id"]}
                   if isinstance(book, ParsedSourceBook) else {}),
                "paragraph_count": paragraph_count,
                "chunk_count": chunk_count,
                "word_count": word_count,
                "sentence_count": sentence_count,
                "selected_section_ids": canonical_selection,
                "policy_version": POLICY_VERSION,
                "model": {"name": self.embedder.model_name, "identity": model_identity,
                          "dimension": vectors.shape[1], "configuration": self.provider_configuration(self.embedder)},
                "chunking": {
                    "mode": "paragraph" if sentences_per_chunk == 0 else "sentence_window",
                    "sentences_per_chunk": sentences_per_chunk,
                    "sentence_model_identity": sentence_model_identity,
                },
            }
            if check_cancel:
                check_cancel()
                if hashlib.sha256(SafeEpubReader._read_source(Path(path).expanduser())).hexdigest() != book.content_sha256:
                    raise WispError("source_changed", "The source changed while its passages were prepared. Review it again.", status_code=409)
                metadata["index_vector_sha256"] = hashlib.sha256(vectors.tobytes()).hexdigest()
            self.store.save(book_id, metadata, cached_paragraphs, vectors)
        if check_cancel:
            check_cancel()
            if self._sentence_model_identity() != sentence_model_identity or str(self.embedder.model_identity()) != model_identity or self.provider_configuration(self.embedder) != model_configuration:
                raise WispError("model_identity_changed", "A model changed during book preparation. Retry with the reviewed models.", status_code=409)
        if progress:
            progress("verified complete book", chunk_count, chunk_count)
        return {
            "book": {
                "book_id": book_id,
                "title": book.title,
                "authors": book.authors,
                **({"format": book.source_format, "extraction_id": book.extraction["extraction_id"],
                    "source_id": book.document["source_id"]} if isinstance(book, ParsedSourceBook) else {}),
                "paragraph_count": paragraph_count,
                "chunk_count": chunk_count,
                "word_count": word_count,
                "sentence_count": sentence_count,
                "selected_section_ids": canonical_selection,
                "cache_hit": cache_hit,
                "model": self.embedder.model_name,
                "chunking": {
                    "mode": "paragraph" if sentences_per_chunk == 0 else "sentence_window",
                    "sentences_per_chunk": sentences_per_chunk,
                },
            },
            "warnings": book.warnings,
        }

    def run_probe(
        self, book_ids: list[str], probe: str, top_k: int, retrieval_mode: str = "per_book"
    ) -> dict[str, object]:
        if retrieval_mode not in ("per_book", "combined"):
            raise WispError("invalid_retrieval_mode", "Choose per-book or combined retrieval.", status_code=422)
        if type(top_k) is not int or not 1 <= top_k <= MAX_TOP_K:
            raise WispError(
                "invalid_top_k",
                f"Retrieval count must be between 1 and {MAX_TOP_K}.",
                status_code=422,
            )
        unique_book_ids = list(dict.fromkeys(book_ids))
        if not unique_book_ids:
            raise WispError("no_books_selected", "Select at least one indexed book.")
        cleaned_probe = probe.strip()
        if not cleaned_probe:
            raise WispError("empty_probe", "Enter a semantic probe before searching.")

        cached_books = [(book_id, self.store.load(book_id)) for book_id in unique_book_ids]
        provider = self.provider_for_model(cached_books[0][1].metadata["model"])
        model_identities = {
            str(cached.metadata.get("model", {}).get("identity", "")) for _id, cached in cached_books
        }
        current_identity = str(provider.model_identity())
        if model_identities != {current_identity}:
            raise WispError(
                "model_identity_changed",
                "One or more book indexes were created with a different embedding model build. Re-index them.",
                status_code=409,
            )
        for _, cached in cached_books:
            self.provider_for_model(cached.metadata["model"])
        raw_query = np.asarray(provider.embed_query(cleaned_probe), dtype=np.float32)
        if str(provider.model_identity()) != current_identity:
            raise WispError(
                "model_identity_changed",
                "The embedding model changed while the probe was running. Run the probe again.",
                status_code=409,
            )
        if raw_query.ndim != 1:
            raise WispError("invalid_embeddings", "The embedding model returned an invalid query vector.")

        public_books: list[dict[str, object]] = []
        candidate_matches: list[dict[str, Any]] = []
        exact_scores: dict[tuple[str, str], float] = {}
        for book_id, cached in cached_books:
            cached_texts = [str(chunk.get("text", "")) for chunk in cached.paragraphs]
            effective_word_counts = [
                int(chunk["word_count"])
                if "word_count" in chunk
                else count_words(text)
                for chunk, text in zip(cached.paragraphs, cached_texts, strict=True)
            ]
            missing_sentence_counts = any(
                "sentence_count" not in chunk for chunk in cached.paragraphs
            )
            derived_sentence_counts = (
                [len(boundaries) for boundaries in self._sentence_boundaries(cached_texts)]
                if missing_sentence_counts
                else []
            )
            effective_sentence_counts = [
                int(chunk["sentence_count"])
                if "sentence_count" in chunk
                else derived_sentence_counts[index]
                for index, chunk in enumerate(cached.paragraphs)
            ]
            book_word_count = (
                int(cached.metadata["word_count"])
                if "word_count" in cached.metadata
                else sum(effective_word_counts)
            )
            book_sentence_count = (
                int(cached.metadata["sentence_count"])
                if "sentence_count" in cached.metadata
                else sum(effective_sentence_counts)
            )
            vectors = validate_and_normalize(
                cached.vectors,
                expected_rows=len(cached.paragraphs),
                expected_dimension=raw_query.shape[0],
            )
            query = validate_and_normalize(
                [raw_query], expected_rows=1, expected_dimension=vectors.shape[1]
            )[0]
            scores = vectors @ query
            order = np.argsort(-scores, kind="stable")[: min(top_k, len(scores))]
            public_matches: list[dict[str, object]] = []
            for rank, paragraph_index in enumerate(order.tolist(), start=1):
                paragraph = cached.paragraphs[paragraph_index]
                source = paragraph.get("source", {})
                score = round(float(scores[paragraph_index]), 8)
                public_match: dict[str, object] = {
                    "rank": rank,
                    "score": score,
                    "chunk_id": paragraph["id"],
                    "paragraph_id": paragraph.get("paragraph_id", paragraph["id"]),
                    "section_id": paragraph["section_id"],
                    "section_label": paragraph["section_label"],
                    "text": paragraph["text"],
                    "word_count": effective_word_counts[paragraph_index],
                    "sentence_count": effective_sentence_counts[paragraph_index],
                    "source": {
                        "href": source.get("href", ""),
                        "block_index": source.get("block_index", 0),
                        "paragraph_char_start": source.get("paragraph_char_start", 0),
                        "paragraph_char_end": source.get(
                            "paragraph_char_end", len(str(paragraph["text"]))
                        ),
                        "sentence_start": source.get("sentence_start", 0),
                        "sentence_end": source.get(
                            "sentence_end", effective_sentence_counts[paragraph_index]
                        ),
                    },
                }
                public_matches.append(public_match)
                candidate_matches.append({"book_id": book_id, **public_match})
                exact_scores[(book_id, str(paragraph["id"]))] = float(scores[paragraph_index])
            public_books.append(
                {
                    "book_id": book_id,
                    "title": cached.metadata.get("title", "Untitled"),
                    "authors": cached.metadata.get("authors", []),
                    "paragraph_count": int(cached.metadata.get("paragraph_count", 0)),
                    "chunk_count": int(cached.metadata.get("chunk_count", len(cached.paragraphs))),
                    "word_count": book_word_count,
                    "sentence_count": book_sentence_count,
                    "chunking": cached.metadata.get("chunking", {"mode": "paragraph", "sentences_per_chunk": 0}),
                    "matches": public_matches,
                }
            )

        if retrieval_mode == "combined":
            # A group's global top-k is contained in the union of its member
            # top-k sets. Stable sorting preserves selected-book order and source
            # paragraph order for ties, without pooling incompatible spaces.
            candidate_matches = sorted(
                candidate_matches,
                key=lambda match: -exact_scores[(match["book_id"], match["chunk_id"])],
            )[:top_k]
            chosen = {(match["book_id"], match["chunk_id"]): rank
                      for rank, match in enumerate(candidate_matches, start=1)}
            for match in candidate_matches:
                match["group_rank"] = chosen[(match["book_id"], match["chunk_id"])]
            for public_book in public_books:
                public_book["matches"] = [
                    {**match, "group_rank": chosen[(public_book["book_id"], match["chunk_id"])]}
                    for match in public_book["matches"]
                    if (public_book["book_id"], match["chunk_id"]) in chosen
                ]
        return {
            "probe": cleaned_probe,
            "model": {"name": provider.model_name, "identity": current_identity,
                      "dimension": provider.dimension, "configuration": self.provider_configuration(provider)},
            "top_k": top_k,
            "retrieval_mode": retrieval_mode,
            "books": public_books,
            "candidates_by_pos": self.pos_extractor.candidates(candidate_matches),
        }

    def _sentence_boundaries(self, texts: list[str]) -> list[list[tuple[int, int]]]:
        sentence_boundaries = getattr(self.pos_extractor, "sentence_boundaries", None)
        if callable(sentence_boundaries):
            return sentence_boundaries(texts)
        # Injected test doubles predating sentence windows treat each paragraph as
        # one sentence. The production spaCy adapter always supplies exact spans.
        return [[(0, len(text))] for text in texts]

    def _sentence_model_identity(self) -> str:
        sentence_identity = getattr(self.pos_extractor, "sentence_model_identity", None)
        if callable(sentence_identity):
            return str(sentence_identity())
        return str(getattr(self.pos_extractor, "model_name", POS_MODEL))
