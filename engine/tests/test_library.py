from __future__ import annotations

import hashlib
import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from wisp_slice.errors import WispError
from wisp_slice.library import LibraryStore, matches_filters, validate_metadata

from .helpers import make_epub, standard_sections
from .test_engine import build_engine


def setup_library(tmp_path):
    engine, embedder = build_engine(tmp_path)
    library = LibraryStore(engine.store.root)
    return engine, embedder, library


def add_book(tmp_path, library, *, name="first", title="Invented Orbit"):
    original = make_epub(tmp_path / f"{name}.epub", standard_sections(), title=title)
    return original, library.import_source(str(original))


def review(library, source):
    inspection = library.inspect_source(source["source_id"])
    return {"source_id": source["source_id"],
            "expected_inspection_id": inspection["book"]["inspection_id"],
            "selected_section_ids": [section["id"] for section in inspection["sections"]
                                     if section["selected_by_default"]]}


def test_import_copies_without_modifying_original_and_has_stable_identity(tmp_path):
    engine, embedder, library = setup_library(tmp_path)
    original, source = add_book(tmp_path, library)
    before = original.read_bytes()
    managed = Path(source["source_path"])
    assert managed.parent == library.books_folder
    assert managed.read_bytes() == before
    assert original.read_bytes() == before
    assert source["title"] == "Invented Orbit"
    assert source["available"] is True
    assert library.import_source(str(original))["source_id"] == source["source_id"]
    assert len(library.list_sources()) == 1
    assert engine.store.list_books() == []
    assert library.list_embeddings() == []
    assert embedder.document_calls == 0


def test_metadata_add_edit_delete_and_stale_revision(tmp_path):
    _, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    updated = library.update_source(source["source_id"], title="New title", authors=["A", "B"],
                                    metadata={"decade": 1980, "genre": ["space", "utopia"],
                                              "origin": [{"value": "Somewhere", "source": "User notes", "confidence": "uncertain"}]},
                                    expected_revision=source["revision"])
    assert updated["revision"] == 2
    assert updated["authors"] == ["A", "B"]
    with pytest.raises(WispError, match="changed"):
        library.update_source(source["source_id"], title="Lost", authors=[], metadata={}, expected_revision=1)
    changed = library.update_source(source["source_id"], title="New title", authors=[], metadata={}, expected_revision=2)
    assert changed["metadata"] == {}
    assert changed["authors"] == []
    with sqlite3.connect(library.database_path) as database:
        assert database.execute("SELECT COUNT(*) FROM library_revisions WHERE kind='source'").fetchone()[0] == 3
        with pytest.raises(sqlite3.IntegrityError):
            database.execute("DELETE FROM library_revisions")


def test_refresh_renames_preserves_metadata_and_catalogs_unsupported_files(tmp_path):
    _, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    library.update_source(source["source_id"], title="Curated title", authors=[], metadata={"decade": "70s"}, expected_revision=1)
    renamed = library.books_folder / "filename does not define title.epub"
    Path(source["source_path"]).rename(renamed)
    (library.books_folder / "not a book.bin").write_bytes(b"invented unsupported fixture")
    sources = library.list_sources()
    restored = next(item for item in sources if item["source_id"] == source["source_id"])
    assert restored["title"] == "Curated title"
    assert restored["metadata"] == {"decade": "70s"}
    assert restored["source_path"] == str(renamed)
    assert library.source_path(source["source_id"]) == renamed
    unsupported = next(item for item in sources if item["format"] == "bin")
    assert unsupported["status"] == "unsupported"
    assert unsupported["title"] == "Untitled book"


def test_deleted_source_does_not_delete_history_or_index(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    indexed = engine.index_sources(library, [review(library, source)])
    Path(source["source_path"]).unlink()
    assert library.list_sources()[0]["status"] == "missing"
    assert engine.store.exists(indexed["books"][0]["book_id"])
    with pytest.raises(WispError) as error:
        library.source_path(source["source_id"])
    assert error.value.status_code == 404


def test_saved_embeddings_are_explicit_and_snapshot_metadata(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    indexed = engine.index_sources(library, [review(library, source)], 2)
    book_id = indexed["books"][0]["book_id"]
    assert library.list_embeddings() == []
    assert library.embedding_coverage([book_id])["unsaved_book_ids"] == [book_id]
    saved = library.save_embedding("Two-sentence experiment", [book_id])
    assert saved["chunking"]["sentences_per_chunk"] == 2
    assert saved["members"][0]["source_id"] == source["source_id"]
    assert library.get_embedding(saved["embedding_id"], verify=True)["available"]
    assert library.embedding_coverage([book_id])["unsaved_book_ids"] == []
    library.update_source(source["source_id"], title="Later title", authors=[], metadata={"later": True}, expected_revision=1)
    reopened = LibraryStore(engine.store.root).get_embedding(saved["embedding_id"])
    assert reopened["members"][0]["title"] == "Invented Orbit"
    assert "later" not in reopened["members"][0]["metadata"]
    assert reopened["manifest_sha256"] == saved["manifest_sha256"]


def test_saved_embedding_artifact_change_detected_without_modifying_manifest(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    book_id = engine.index_sources(library, [review(library, source)])["books"][0]["book_id"]
    saved = library.save_embedding("Archive", [book_id])
    metadata_path = engine.store._book_dir(book_id) / "metadata.json"
    metadata_path.write_text(metadata_path.read_text() + " ", encoding="utf-8")
    with pytest.raises(WispError) as error:
        library.get_embedding(saved["embedding_id"], verify=True)
    assert error.value.code == "embedding_artifact_changed"
    coverage = library.embedding_coverage([book_id])
    assert coverage["unsaved_book_ids"] == [book_id]
    assert coverage["invalid_embedding_ids"] == [saved["embedding_id"]]
    assert library.get_embedding(saved["embedding_id"])["manifest_sha256"] == saved["manifest_sha256"]


def test_group_index_preflights_all_reviews_before_embedding(tmp_path):
    engine, embedder, library = setup_library(tmp_path)
    _, first = add_book(tmp_path, library)
    _, second = add_book(tmp_path, library, name="second", title="Other invented orbit")
    requests = [review(library, first), review(library, second)]
    requests[1]["expected_inspection_id"] = "inspection-" + "0" * 20
    with pytest.raises(WispError) as error:
        engine.index_sources(library, requests, 2)
    assert error.value.code == "inspection_changed"
    assert embedder.document_calls == 0
    assert engine.store.list_books() == []


def test_group_index_uniform_chunks_and_explicit_group_save(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, first = add_book(tmp_path, library)
    _, second = add_book(tmp_path, library, name="second", title="Other invented orbit")
    for source in (first, second):
        library.update_source(source["source_id"], title=source["title"], authors=source["authors"],
                              metadata={"genre": ["space", "quiet"]}, expected_revision=1)
    group = library.create_group("Quiet space", "book", filters=[{"field": "genre", "operator": "equals", "value": "space"}])
    resolved = library.resolve_group(group["group_id"])
    assert len(resolved["members"]) == 2
    results = engine.index_sources(library, [review(library, source) for source in resolved["members"]], 3)
    assert results["saved"] is False
    ids = [book["book_id"] for book in results["books"]]
    assert all(book["chunking"]["sentences_per_chunk"] == 3 for book in results["books"])
    saved = library.save_embedding("Group database", ids, group_id=group["group_id"], expected_group_revision=group["revision"])
    assert saved["group_snapshot"]["name"] == "Quiet space"
    assert len(saved["members"]) == 2
    assert library.get_embedding(saved["embedding_id"], verify=True)["book_ids"] == ids


def test_mixed_chunk_sizes_rejected_with_no_saved_embedding(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, first = add_book(tmp_path, library)
    _, second = add_book(tmp_path, library, name="second", title="Other invented orbit")
    ids = [engine.index_sources(library, [review(library, first)], 1)["books"][0]["book_id"],
           engine.index_sources(library, [review(library, second)], 2)["books"][0]["book_id"]]
    with pytest.raises(WispError) as error:
        library.save_embedding("Incompatible", ids)
    assert error.value.code == "incompatible_chunk_sizes"
    assert library.list_embeddings() == []


def test_groups_dynamic_all_any_multi_value_and_explicit_membership(tmp_path):
    _, _, library = setup_library(tmp_path)
    poem_a = {"poem_id": "poem-" + "a" * 32, "name": "Night", "authors": ["One", "Two"], "metadata": {"genre": ["space", "quiet"], "decade": 1980}}
    poem_b = {"poem_id": "poem-" + "b" * 32, "name": "Dawn", "authors": ["Other"], "metadata": {"genre": ["earth"], "decade": 1980}}
    group = library.create_group("Paired constraints", "poem", filters=[
        {"field": "genre", "operator": "equals", "value": ["SPACE", "other"]},
        {"field": "decade", "operator": "equals", "value": 1980}])
    assert library.resolve_group(group["group_id"], poem_rows=[poem_a, poem_b])["member_ids"] == [poem_a["poem_id"]]
    library.update_group(group["group_id"], name=group["name"], entity_type="poem", expected_revision=1,
                         filters=group["filters"], match="any")
    assert len(library.resolve_group(group["group_id"], poem_rows=[poem_a, poem_b])["members"]) == 2
    assert matches_filters(poem_a, [{"field": "authors", "operator": "contains", "value": "tw"}])
    empty = library.create_group("Empty", "poem")
    assert library.resolve_group(empty["group_id"], poem_rows=[poem_a])["members"] == []
    pinned = library.create_group("Pinned", "poem", member_ids=[poem_a["poem_id"], "poem-" + "c" * 32])
    resolved = library.resolve_group(pinned["group_id"], poem_rows=[poem_a, poem_b])
    assert resolved["member_ids"] == [poem_a["poem_id"]]
    assert resolved["missing_member_ids"] == ["poem-" + "c" * 32]


def test_combined_retrieval_is_total_k_and_per_book_remains_default(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, first = add_book(tmp_path, library)
    _, second = add_book(tmp_path, library, name="second", title="Other invented orbit")
    ids = [book["book_id"] for book in engine.index_sources(library, [review(library, first), review(library, second)])["books"]]
    per_book = engine.run_probe(ids, "red", 2)
    combined = engine.run_probe(ids, "red", 2, "combined")
    assert per_book["retrieval_mode"] == "per_book"
    assert sum(len(book["matches"]) for book in per_book["books"]) == 4
    assert combined["retrieval_mode"] == "combined"
    assert sum(len(book["matches"]) for book in combined["books"]) == 2
    assert sorted(match["group_rank"] for book in combined["books"] for match in book["matches"]) == [1, 2]
    assert combined["candidates_by_pos"]["NOUN"][0]["provenance"][0]["book_id"] in ids


def test_library_future_schema_refusal_and_metadata_validation(tmp_path):
    _, _, library = setup_library(tmp_path)
    library.list_groups()
    with sqlite3.connect(library.database_path) as connection:
        connection.execute("PRAGMA user_version=999")
    before = library.database_path.read_bytes()
    with pytest.raises(WispError) as error:
        library.list_groups()
    assert error.value.code == "library_schema_too_new"
    assert library.database_path.read_bytes() == before
    for metadata in ({"x": float("nan")}, {"": "empty key"}, {"huge": "a" * (256 * 1024)}):
        with pytest.raises(WispError):
            validate_metadata(metadata)


def test_saved_manifest_tamper_is_detected(tmp_path):
    _, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    with sqlite3.connect(library.database_path) as connection:
        connection.execute("UPDATE library_documents SET payload='{}' WHERE id=?", (source["source_id"],))
    with pytest.raises(WispError) as error:
        library.get_source(source["source_id"])
    assert error.value.code == "library_corrupt"


def test_concurrent_imports_share_identity_without_overwriting(tmp_path):
    _, _, library = setup_library(tmp_path)
    source_path = make_epub(tmp_path / "concurrent.epub", standard_sections())
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda _: library.import_source(str(source_path)), range(3)))
    assert len({source["source_id"] for source in results}) == 1
    assert len(library.list_sources()) == 1
    assert Path(results[0]["source_path"]).read_bytes() == source_path.read_bytes()


def test_concurrent_foreign_destination_is_never_overwritten(tmp_path, monkeypatch):
    _, _, library = setup_library(tmp_path)
    source_path = make_epub(tmp_path / "race.epub", standard_sections())
    import wisp_slice.library as module
    native_link = module.os.link
    created = []

    def occupy_destination(temporary, destination):
        destination.write_bytes(b"new user file arrived during import")
        created.append(destination)
        return native_link(temporary, destination)

    monkeypatch.setattr(module.os, "link", occupy_destination)
    with pytest.raises(WispError) as error:
        library.import_source(str(source_path))
    assert error.value.code == "source_collision"
    assert created[0].read_bytes() == b"new user file arrived during import"
    assert not list(library.books_folder.glob(".import-*"))


def test_replaced_source_preserves_old_card_and_requires_new_review(tmp_path):
    engine, embedder, library = setup_library(tmp_path)
    _, original = add_book(tmp_path, library)
    old_review = review(library, original)
    source_path = Path(original["source_path"])
    make_epub(source_path, standard_sections(), title="Entirely new edition")
    cards = library.list_sources()
    assert len(cards) == 2
    assert next(card for card in cards if card["source_id"] == original["source_id"])["status"] == "changed"
    with pytest.raises(WispError):
        engine.index_sources(library, [old_review])
    assert embedder.document_calls == 0


def test_group_metadata_revision_change_blocks_saved_origin_claim(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    group = library.create_group("Original grouping", "book", member_ids=[source["source_id"]])
    indexed = engine.index_sources(library, [review(library, source)])
    library.update_group(group["group_id"], name="Different meaning", entity_type="book", filters=[],
                         member_ids=[source["source_id"]], metadata={"changed": True}, expected_revision=1)
    with pytest.raises(WispError) as error:
        library.save_embedding("Old experiment", [indexed["books"][0]["book_id"]],
                               group_id=group["group_id"], expected_group_revision=1)
    assert error.value.code == "entity_revision_conflict"
    assert library.list_embeddings() == []


@pytest.mark.parametrize("revision", [None, 0, -1, True, 1.0, "1"])
def test_group_embedding_requires_positive_reviewed_revision(tmp_path, revision):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    group = library.create_group("Reviewed group", "book", member_ids=[source["source_id"]])
    book_id = engine.index_sources(library, [review(library, source)])["books"][0]["book_id"]
    with pytest.raises(WispError) as error:
        library.save_embedding("Must not bypass review", [book_id], group_id=group["group_id"],
                               expected_group_revision=revision)
    assert error.value.code == "invalid_revision"
    assert error.value.status_code == 422
    assert library.list_embeddings() == []


def test_poem_dependency_save_buckets_different_chunks_atomically(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    reviewed = review(library, source)
    ids = [engine.index_sources(library, [reviewed], window)["books"][0]["book_id"] for window in (0, 1, 2)]
    result = library.save_embedding_dependencies("Poem source history", ids)
    assert result["book_ids"] == ids
    assert len(result["embeddings"]) == 3
    assert [embedding["name"] for embedding in result["embeddings"]] == ["Poem source history · 1", "Poem source history · 2", "Poem source history · 3"]
    assert library.embedding_coverage(ids)["unsaved_book_ids"] == []


def test_dependency_save_preflights_all_indexes_before_any_manifest(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    book_id = engine.index_sources(library, [review(library, source)])["books"][0]["book_id"]
    with pytest.raises(WispError):
        library.save_embedding_dependencies("Must not partly save", [book_id, "book-" + "0" * 24])
    assert library.list_embeddings() == []


def test_dependency_save_transaction_rolls_back_all_manifests_on_failure(tmp_path, monkeypatch):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    reviewed = review(library, source)
    ids = [engine.index_sources(library, [reviewed], window)["books"][0]["book_id"] for window in (0, 1)]
    native = library._put_in_transaction
    calls = 0

    def fail_second(connection, kind, identifier, payload, *, expected_revision):
        nonlocal calls
        calls += 1
        native(connection, kind, identifier, payload, expected_revision=expected_revision)
        if calls == 2:
            raise RuntimeError("synthetic transaction interruption")

    monkeypatch.setattr(library, "_put_in_transaction", fail_second)
    with pytest.raises(RuntimeError):
        library.save_embedding_dependencies("No partial save", ids)
    assert library.list_embeddings() == []
    assert all(engine.store.exists(book_id) for book_id in ids)
