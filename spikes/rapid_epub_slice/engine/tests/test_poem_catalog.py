import hashlib
import sqlite3

import pytest

from wisp_slice.errors import WispError
from wisp_slice.workspace import SCHEMA_VERSION, WorkspaceStore


def payload(text="  One\tstar\r\n\r\nreturns  \n"):
    return {"name": "Signal", "original_text": text, "transformed_text": text,
            "occurrences": [], "provenance": {"probe": "machine dreams"},
            "session_payload": {"exact_editor": text, "mode": "edit"}}


def test_standalone_metadata_and_embedding_snapshot_are_exact_and_revision_safe(tmp_path):
    store = WorkspaceStore(tmp_path / "private")
    data = payload()
    first = store.create_poem(**data, authors=["Test Poet"],
                              metadata={"year": 2026, "theme": ["stars"], "origin": {"source": "self"}},
                              embedding_snapshot={"embedding_ids": ["embedding-example"],
                                                  "settings": {"top_k": 5}, "members": [{"model": "fake", "book_id": "book-example"}]})
    assert first["revision"] == 1
    assert first["title"] == "Signal"
    assert first["lineage"] == {"kind": "independent"}
    assert first["snapshot_sha256"] != first["complete_snapshot_sha256"]
    second = store.update_poem_metadata(first["poem_id"], expected_revision=1,
                                        title="New title", authors=["A", "B"], metadata={})
    for key in ("original_text", "transformed_text", "occurrences", "provenance", "session_payload", "embedding_snapshot"):
        assert second[key] == first[key]
    assert second["metadata"] == {}
    assert second["authors"] == ["A", "B"]
    assert store.get_poem_revision(first["poem_id"], 1) == first
    reopened = WorkspaceStore(store.root)
    assert reopened.get_poem(first["poem_id"]) == second
    summary = reopened.snapshot()["poems"][0]
    assert summary["title"] == "New title" and summary["authors"] == ["A", "B"]
    with pytest.raises(WispError, match="changed"):
        store.update_poem_metadata(first["poem_id"], expected_revision=1, title="stale", authors=[], metadata={})


def test_edited_variant_pins_parent_revision_and_independent_copy_has_no_parent(tmp_path):
    store = WorkspaceStore(tmp_path / "private")
    original = store.create_poem(**payload())
    variant = store.create_poem(**payload("New draft\n"), variant_of={"poem_id": original["poem_id"], "revision": 1})
    assert variant["transformed_text"] == "New draft\n"
    assert variant["lineage"]["parent_snapshot_sha256"] == original["complete_snapshot_sha256"]
    assert variant["lineage"]["root_poem_id"] == original["poem_id"]
    linked_copy = store.copy_poem(variant["poem_id"], 1, name="Linked", as_variant=True)
    assert linked_copy["lineage"]["parent_poem_id"] == variant["poem_id"]
    assert linked_copy["lineage"]["root_poem_id"] == original["poem_id"]
    independent = store.copy_poem(variant["poem_id"], 1, name="Independent", as_variant=False)
    assert independent["lineage"] == {"kind": "independent"}
    assert independent["session_payload"] == variant["session_payload"]
    assert len(store.list_sessions()) == 1  # implicit backing scope reused


@pytest.mark.parametrize("extra", [{"authors": "not a list"}, {"authors": [""]},
                                    {"metadata": []}, {"metadata": {"": "bad"}},
                                    {"embedding_snapshot": []}, {"variant_of": {"poem_id": "bad"}}])
def test_invalid_catalog_inputs_do_not_create_poems(tmp_path, extra):
    store = WorkspaceStore(tmp_path / "private")
    with pytest.raises(WispError):
        store.create_poem(**payload(), **extra)
    assert store.list_poems() == []


def test_schema_one_migration_preserves_historical_hashes_and_immutable_rows(tmp_path):
    store = WorkspaceStore(tmp_path / "private")
    saved = store.create_poem(**payload())
    connection = sqlite3.connect(store.database_path)
    connection.execute("DROP TRIGGER poem_catalog_no_delete")
    connection.execute("DROP TRIGGER poem_catalog_no_update")
    connection.execute("DROP TABLE poem_catalog_snapshots")
    connection.execute("UPDATE workspace_meta SET value='1' WHERE key='schema_version'")
    connection.execute("PRAGMA user_version=1")
    before = connection.execute("SELECT * FROM poem_snapshots").fetchall()
    connection.commit()
    connection.close()
    migrated = WorkspaceStore(store.root)
    historic = migrated.get_poem_revision(saved["poem_id"], 1)
    backups = list(store.root.glob("workspace.schema-v1.*.sqlite3"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as backup:
        assert backup.execute("SELECT value FROM workspace_meta WHERE key='schema_version'").fetchone()[0] == "1"
        assert backup.execute("SELECT * FROM poem_snapshots").fetchall() == before
    assert historic["snapshot_sha256"] == saved["snapshot_sha256"]
    assert historic["complete_snapshot_sha256"] == saved["snapshot_sha256"]
    assert historic["authors"] == []
    revised = migrated.update_poem_metadata(saved["poem_id"], expected_revision=1,
                                            title="Catalogued", authors=["New"], metadata={"tag": "night"})
    connection = sqlite3.connect(migrated.database_path)
    assert connection.execute("SELECT * FROM poem_snapshots WHERE revision=1").fetchall() == before
    assert connection.execute("SELECT value FROM workspace_meta WHERE key='schema_version'").fetchone()[0] == str(SCHEMA_VERSION)
    with pytest.raises(sqlite3.IntegrityError):
        connection.execute("UPDATE poem_catalog_snapshots SET payload_json='{}'")
    connection.close()
    assert revised["revision"] == 2
    assert len(list(store.root.glob("workspace.schema-v1.*.sqlite3"))) == 1


def test_catalog_corruption_is_detected_and_hash_is_canonical(tmp_path):
    store = WorkspaceStore(tmp_path / "private")
    saved = store.create_poem(**payload(), metadata={"mood": "night"})
    assert saved["complete_snapshot_sha256"] == hashlib.sha256(
        (saved["snapshot_sha256"] + ":" + saved["catalog_sha256"]).encode()
    ).hexdigest()
    connection = sqlite3.connect(store.database_path)
    connection.execute("DROP TRIGGER poem_catalog_no_update")
    connection.execute("UPDATE poem_catalog_snapshots SET payload_json='{}'")
    connection.commit()
    connection.close()
    with pytest.raises(WispError) as caught:
        store.get_poem(saved["poem_id"])
    assert caught.value.code == "workspace_corrupt"
