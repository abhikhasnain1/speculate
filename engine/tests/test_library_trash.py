from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from wisp_slice.errors import WispError
from wisp_slice.library import LibraryStore
from wisp_slice import trash as trash_sql

from .test_library import setup_library, add_book, review


def test_source_trash_moves_managed_duplicates_not_original_and_restores_exact(tmp_path):
    engine, _, library = setup_library(tmp_path)
    original, source = add_book(tmp_path, library)
    before = original.read_bytes()
    duplicate = library.books_folder / "duplicate name.epub"
    duplicate.write_bytes(before)
    book_id = engine.index_sources(library, [review(library, source)])["books"][0]["book_id"]
    saved = library.save_embedding("Keep vectors", [book_id])
    entry = library.trash_source(source["source_id"], expected_revision=1, expected_trash_revision=0)
    assert entry["state"] == "trashed"
    assert entry["trash_revision"] == 1
    assert len(entry["files"]) == 2
    assert original.read_bytes() == before
    assert not Path(source["source_path"]).exists()
    assert not duplicate.exists()
    assert library.list_sources() == []
    assert all(Path(file["trash_path"]).read_bytes() == before for file in entry["files"])
    assert library.get_embedding(saved["embedding_id"], verify=True)["available"]
    restored = library.restore_source(source["source_id"], expected_trash_revision=1)
    assert restored["state"] == "restored"
    assert restored["trash_revision"] == 2
    assert len(library.list_sources()) == 1
    assert original.read_bytes() == before
    assert duplicate.read_bytes() == before
    assert library.source_path(source["source_id"]).read_bytes() == before


def test_refresh_reimport_and_stale_editor_cannot_resurrect_source(tmp_path):
    _, _, library = setup_library(tmp_path)
    original, source = add_book(tmp_path, library)
    library.trash_source(source["source_id"], expected_revision=1, expected_trash_revision=0)
    with pytest.raises(WispError) as error:
        library.import_source(str(original))
    assert error.value.code == "entity_trashed"
    assert not Path(source["source_path"]).exists()
    (library.books_folder / "manually reintroduced.epub").write_bytes(original.read_bytes())
    assert library.list_sources() == []
    with pytest.raises(WispError):
        library.update_source(source["source_id"], title="Stale editor", authors=[], metadata={}, expected_revision=1)
    with pytest.raises(WispError):
        library.source_path(source["source_id"])
    assert library.get_source(source["source_id"])["title"] == source["title"]


def test_source_restore_never_overwrites_replaced_filename(tmp_path):
    _, _, library = setup_library(tmp_path)
    original, source = add_book(tmp_path, library)
    library.update_source(source["source_id"], title="Curated", authors=["A"], metadata={"era": ["one", "two"]}, expected_revision=1)
    library.trash_source(source["source_id"], expected_revision=2, expected_trash_revision=0)
    previous = Path(source["source_path"])
    previous.write_bytes(b"Unrelated new user content")
    restored = library.restore_source(source["source_id"], expected_trash_revision=1)
    assert restored["state"] == "restored"
    assert previous.read_bytes() == b"Unrelated new user content"
    current = library.get_source(source["source_id"])
    assert current["source_path"] != str(previous)
    assert Path(current["source_path"]).read_bytes() == original.read_bytes()
    assert current["title"] == "Curated"
    assert current["metadata"] == {"era": ["one", "two"]}


def test_missing_or_changed_source_trash_does_not_move_unrelated_bytes(tmp_path):
    _, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    Path(source["source_path"]).write_bytes(b"replacement")
    entry = library.trash_source(source["source_id"], expected_revision=1, expected_trash_revision=0)
    assert entry["files"] == []
    assert Path(source["source_path"]).read_bytes() == b"replacement"
    assert entry["state"] == "trashed"


def test_embedding_trash_retains_shared_vectors_and_metadata_snapshots(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    library.update_source(source["source_id"], title="Curated", authors=["A"], metadata={"era": "future"}, expected_revision=1)
    book_id = engine.index_sources(library, [review(library, source)])["books"][0]["book_id"]
    first = library.save_embedding("First", [book_id])
    second = library.save_embedding("Second", [book_id])
    library.trash_embedding(first["embedding_id"], expected_revision=1, expected_trash_revision=0)
    assert [item["embedding_id"] for item in library.list_embeddings()] == [second["embedding_id"]]
    assert library.get_embedding(first["embedding_id"], verify=True)["members"] == first["members"]
    assert library.embedding_coverage([book_id])["saved_in"][book_id] == [second["embedding_id"]]
    library.trash_source(source["source_id"], expected_revision=2, expected_trash_revision=0)
    third = library.save_embedding("Historical dependency", [book_id])
    assert third["members"][0]["metadata"] == {"era": "future"}
    assert engine.store.exists(book_id)
    library.restore_embedding(first["embedding_id"], expected_trash_revision=1)
    assert not library.is_trashed("embedding", first["embedding_id"])


def test_group_trash_filters_active_members_and_keeps_historical_definition(tmp_path):
    _, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    group = library.create_group("Group", "book", member_ids=[source["source_id"]])
    library.trash_source(source["source_id"], expected_revision=1, expected_trash_revision=0)
    resolved = library.resolve_group(group["group_id"])
    assert resolved["members"] == []
    assert resolved["missing_member_ids"] == [source["source_id"]]
    library.trash_group(group["group_id"], expected_revision=1, expected_trash_revision=0)
    assert library.list_groups() == []
    assert library.get_group(group["group_id"])["member_ids"] == [source["source_id"]]
    with pytest.raises(WispError):
        library.resolve_group(group["group_id"])


def test_trash_generation_prevents_stale_delete_restore_and_aba(tmp_path):
    _, _, library = setup_library(tmp_path)
    group = library.create_group("Group", "book")
    identifier = group["group_id"]
    with pytest.raises(WispError):
        library.trash_group(identifier, expected_revision=99, expected_trash_revision=0)
    assert library.trash_revision("group", identifier) == 0
    library.trash_group(identifier, expected_revision=1, expected_trash_revision=0)
    with pytest.raises(WispError):
        library.restore_group(identifier, expected_trash_revision=0)
    library.restore_group(identifier, expected_trash_revision=1)
    assert library.trash_revision("group", identifier) == 2
    with pytest.raises(WispError):
        library.trash_group(identifier, expected_revision=1, expected_trash_revision=0)
    library.trash_group(identifier, expected_revision=1, expected_trash_revision=2)
    with pytest.raises(WispError):
        library.restore_group(identifier, expected_trash_revision=1)


def test_partial_source_move_is_recoverable_with_no_external_loss(tmp_path, monkeypatch):
    _, _, library = setup_library(tmp_path)
    original, source = add_book(tmp_path, library)
    native = library._move_verified
    calls = 0

    def interrupted(source_path, destination, digest):
        nonlocal calls
        calls += 1
        native(source_path, destination, digest)
        raise OSError("synthetic post-move interruption")

    monkeypatch.setattr(library, "_move_verified", interrupted)
    entry = library.trash_source(source["source_id"], expected_revision=1, expected_trash_revision=0)
    assert entry["state"] == "needs_attention"
    assert original.is_file()
    assert library.list_sources() == []
    monkeypatch.setattr(library, "_move_verified", native)
    restored = library.restore_source(source["source_id"], expected_trash_revision=1)
    assert restored["state"] == "restored"
    assert library.source_path(source["source_id"]).read_bytes() == original.read_bytes()


def test_crash_journal_recovered_after_fresh_store(tmp_path, monkeypatch):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    monkeypatch.setattr(library, "_finish_source_trash", lambda entry: (_ for _ in ()).throw(KeyboardInterrupt()))
    with pytest.raises(KeyboardInterrupt):
        library.trash_source(source["source_id"], expected_revision=1, expected_trash_revision=0)
    reopened = LibraryStore(engine.store.root)
    assert reopened.list_trash()[0]["state"] == "planned"
    assert reopened.list_sources() == []
    recovered = reopened.recover_source_trash()
    assert recovered[0]["state"] == "trashed"
    assert not Path(source["source_path"]).exists()


def test_recovery_rejects_tampered_path_outside_managed_areas(tmp_path):
    _, _, library = setup_library(tmp_path)
    original, source = add_book(tmp_path, library)
    with library._connection(write=True) as connection:
        trash_sql.mark_trashed(connection, "source", source["source_id"], name="Bad journal", entity_revision=1,
                               expected_trash_revision=0, state="planned", files=[{
                                   "source_path": str(original), "trash_path": str(library.root / "Trash" / "bad.epub"),
                                   "sha256": source["content_sha256"]}])
    library.recover_source_trash()
    assert original.is_file()
    assert Path(source["source_path"]).is_file()
    assert library.list_trash()[0]["state"] == "needs_attention"


def test_visibility_filter_runs_before_limit(tmp_path, monkeypatch):
    _, _, library = setup_library(tmp_path)
    first = library.create_group("First", "book")
    second = library.create_group("Second", "book")
    library.trash_group(second["group_id"], expected_revision=1, expected_trash_revision=0)
    import wisp_slice.library as module
    monkeypatch.setattr(module, "MAX_LIBRARY_ITEMS", 1)
    assert library.list_groups()[0]["group_id"] == first["group_id"]


def test_schema_one_migration_backs_up_and_preserves_manifest_hashes(tmp_path):
    _, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    before_hash = source["manifest_sha256"]
    with sqlite3.connect(library.database_path) as connection:
        connection.execute("DROP TABLE trash_items")
        connection.execute("PRAGMA user_version=1")
    reopened = LibraryStore(library.root)
    assert reopened.get_source(source["source_id"])["manifest_sha256"] == before_hash
    backups = list(library.root.glob("library.schema-v1.*.sqlite3"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 1
    with sqlite3.connect(library.database_path) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 2
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute("DELETE FROM library_revisions")


def _pending_source_move(tmp_path, monkeypatch):
    _, _, library = setup_library(tmp_path)
    original, source = add_book(tmp_path, library)
    with monkeypatch.context() as patch:
        patch.setattr(library, "_finish_source_trash", lambda entry: (_ for _ in ()).throw(KeyboardInterrupt()))
        with pytest.raises(KeyboardInterrupt):
            library.trash_source(source["source_id"], expected_revision=1, expected_trash_revision=0)
    return library, original, source, library.list_trash()[0]


@pytest.mark.parametrize("redelete", [False, True])
def test_recovery_rechecks_lifecycle_after_candidate_snapshot(tmp_path, monkeypatch, redelete):
    library, original, source, pending = _pending_source_move(tmp_path, monkeypatch)
    native_list = library.list_trash
    captured = False

    def list_then_complete_user_action():
        nonlocal captured
        snapshot = native_list()
        if not captured:
            captured = True
            library.restore_source(source["source_id"], expected_trash_revision=1)
            if redelete:
                library.trash_source(source["source_id"], expected_revision=library.get_source(source["source_id"])["revision"], expected_trash_revision=2)
        return snapshot

    monkeypatch.setattr(library, "list_trash", list_then_complete_user_action)
    result = library.recover_source_trash()
    assert original.is_file()
    if redelete:
        assert result[0]["state"] == "trashed"
        assert result[0]["trash_revision"] == 3
        assert not result[0]["needs_attention"]
        assert all(Path(file["trash_path"]).read_bytes() == original.read_bytes() for file in result[0]["files"])
    else:
        assert result == []
        assert library.trash_revision("source", source["source_id"]) == 2
        assert library.source_path(source["source_id"]).read_bytes() == original.read_bytes()


def test_finish_source_trash_refuses_restored_stale_entry(tmp_path, monkeypatch):
    library, original, source, pending = _pending_source_move(tmp_path, monkeypatch)
    library.restore_source(source["source_id"], expected_trash_revision=1)
    with pytest.raises(WispError) as error:
        library._finish_source_trash(pending)
    assert error.value.code == "trash_revision_conflict"
    assert library.list_trash() == []
    assert library.source_path(source["source_id"]).read_bytes() == original.read_bytes()


@pytest.mark.parametrize("redelete", [False, True])
def test_recovery_error_handler_never_overwrites_newer_lifecycle(tmp_path, monkeypatch, redelete):
    library, original, source, pending = _pending_source_move(tmp_path, monkeypatch)
    native_finish = library._finish_source_trash

    def change_lifecycle_then_fail(entry):
        if entry["trash_revision"] != pending["trash_revision"]:
            return native_finish(entry)
        library.restore_source(source["source_id"], expected_trash_revision=1)
        if redelete:
            library.trash_source(source["source_id"], expected_revision=library.get_source(source["source_id"])["revision"], expected_trash_revision=2)
        raise OSError("synthetic failure after concurrent lifecycle update")

    monkeypatch.setattr(library, "_finish_source_trash", change_lifecycle_then_fail)
    recovered = library.recover_source_trash()
    assert original.is_file()
    if redelete:
        assert recovered[0]["state"] == "trashed"
        assert recovered[0]["trash_revision"] == 3
        assert recovered[0]["error"] is None
    else:
        assert recovered == []
        assert library.source_path(source["source_id"]).read_bytes() == original.read_bytes()
