from concurrent.futures import ThreadPoolExecutor
import sqlite3

import pytest

from wisp_slice.errors import WispError
from wisp_slice.publishing import PublicationStore
from wisp_slice.workspace import SCHEMA_VERSION, WorkspaceStore
from wisp_slice.trash import mark_trashed


def poem_payload(name="Signal"):
    return {"name": name, "original_text": "  A star\treturns\r\n\r\n", "transformed_text": "  A star\treturns\r\n\r\n",
            "occurrences": [], "provenance": {"probe": "stars"}, "session_payload": {"draft": "exact draft"},
            "authors": ["Test Poet"], "metadata": {"theme": "night"}, "embedding_snapshot": {"ids": ["synthetic"]}}


def table_rows(workspace, tables=("poems", "poem_snapshots", "poem_catalog_snapshots")):
    with sqlite3.connect(workspace.database_path) as connection:
        return {table: connection.execute(f"SELECT * FROM {table}").fetchall() for table in tables}


def create_zine(workspace, poem, title="Signals"):
    store = PublicationStore(workspace)
    return store, store.create(title=title, page_size="A5", poems=[{"poem_id": poem["poem_id"], "revision": poem["revision"]}])


def test_poem_trash_filters_before_limits_and_updates_all_counts_without_mutating_snapshots(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    older = workspace.create_poem(**poem_payload("Older visible"))
    newer = workspace.create_poem(**poem_payload("Newer hidden"))
    before = table_rows(workspace)
    entry = workspace.trash_poem(newer["poem_id"], expected_revision=1, expected_trash_revision=0)
    assert entry["kind"] == "poem" and entry["entity_id"] == newer["poem_id"]
    assert entry["trash_revision"] == 1 and entry["state"] == "trashed"
    assert entry["can_restore"] and not entry["needs_attention"]
    assert [row["poem_id"] for row in workspace.list_poems(limit=1)] == [older["poem_id"]]
    assert workspace.list_projects()[0]["poem_count"] == 1
    assert workspace.get_project(newer["project_id"])["poem_count"] == 1
    assert workspace.list_sessions()[0]["poem_count"] == 1
    assert workspace.get_session(newer["session_id"])["poem_count"] == 1
    overview = workspace.snapshot()
    assert overview["projects"][0]["poem_count"] == 1 and overview["sessions"][0]["poem_count"] == 1
    assert [row["poem_id"] for row in overview["poems"]] == [older["poem_id"]]
    assert workspace.is_trashed("poem", newer["poem_id"])
    assert workspace.trash_revision("poem", newer["poem_id"]) == 1
    assert table_rows(workspace) == before
    historical = workspace.get_poem_revision(newer["poem_id"], 1)
    assert historical["trashed"] and historical["trash_revision"] == 1
    for field in newer.keys() - {"trashed", "trash_revision"}:
        assert historical[field] == newer[field]
    restored = workspace.restore_poem(newer["poem_id"], expected_trash_revision=1)
    assert restored["state"] == "restored" and restored["trash_revision"] == 2
    assert workspace.list_trash() == [] and len(workspace.list_poems()) == 2
    assert table_rows(workspace) == before


def test_stale_entity_and_trash_revisions_block_delete_restore_aba(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = workspace.create_poem(**poem_payload())
    identifier = saved["poem_id"]
    with pytest.raises(WispError) as stale:
        workspace.trash_poem(identifier, expected_revision=2, expected_trash_revision=0)
    assert stale.value.code == "entity_revision_conflict"
    assert workspace.list_trash() == []
    workspace.trash_poem(identifier, expected_revision=1, expected_trash_revision=0)
    with pytest.raises(WispError) as duplicate:
        workspace.trash_poem(identifier, expected_revision=1, expected_trash_revision=0)
    assert duplicate.value.code == "trash_revision_conflict"
    workspace.restore_poem(identifier, expected_trash_revision=1)
    with pytest.raises(WispError) as stale_delete:
        workspace.trash_poem(identifier, expected_revision=1, expected_trash_revision=0)
    assert stale_delete.value.code == "trash_revision_conflict"
    workspace.trash_poem(identifier, expected_revision=1, expected_trash_revision=2)
    with pytest.raises(WispError) as stale_restore:
        workspace.restore_poem(identifier, expected_trash_revision=1)
    assert stale_restore.value.code == "trash_revision_conflict"
    workspace.restore_poem(identifier, expected_trash_revision=3)
    assert workspace.get_poem(identifier)["revision"] == 1
    assert workspace.trash_revision("poem", identifier) == 4


@pytest.mark.parametrize("operation", ["save", "metadata", "variant", "copy", "zine"])
def test_trashed_poem_refuses_new_mutations_but_keeps_history(tmp_path, operation):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = workspace.create_poem(**poem_payload())
    identifier = saved["poem_id"]
    workspace.trash_poem(identifier, expected_revision=1, expected_trash_revision=0)
    with pytest.raises(WispError) as caught:
        if operation == "save":
            workspace.save_poem_revision(identifier, expected_revision=1, **poem_payload("Edited"))
        elif operation == "metadata":
            workspace.update_poem_metadata(identifier, expected_revision=1, title="Edited", authors=[], metadata={})
        elif operation == "variant":
            workspace.create_poem(**poem_payload("Variant"), variant_of={"poem_id": identifier, "revision": 1})
        elif operation == "copy":
            workspace.copy_poem(identifier, 1, name="Copy", as_variant=False)
        else:
            create_zine(workspace, saved)
    assert caught.value.code == "entity_trashed"
    assert workspace.get_poem_revision(identifier, 1)["complete_snapshot_sha256"] == saved["complete_snapshot_sha256"]
    assert len(table_rows(workspace)["poems"]) == 1


def test_concurrent_duplicate_trash_commits_once(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = workspace.create_poem(**poem_payload())

    def delete(_):
        other = WorkspaceStore(workspace.root)
        try:
            return other.trash_poem(saved["poem_id"], expected_revision=1, expected_trash_revision=0)["state"]
        except WispError as error:
            return error.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(delete, range(2)))
    assert sorted(results) == ["trash_revision_conflict", "trashed"]
    assert len(workspace.list_trash()) == 1


def test_zine_trash_restores_catalog_without_touching_pins_or_exports(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = workspace.create_poem(**poem_payload())
    publications, zine = create_zine(workspace, saved)
    export = publications.render(zine["zine_id"])
    paths = {kind: publications.artifact_path(zine["zine_id"], kind) for kind in export["files"]}
    bytes_before = {kind: path.read_bytes() for kind, path in paths.items()}
    before = table_rows(workspace, ("zine_definitions", "zine_exports", "poem_snapshots"))
    entry = publications.trash_zine(zine["zine_id"], expected_revision=1, expected_trash_revision=0)
    assert entry["kind"] == "zine" and entry["entity_revision"] == 1
    assert publications.list() == []
    assert publications.get(zine["zine_id"])["trashed"]
    assert workspace.list_trash()[0]["entity_id"] == zine["zine_id"]
    assert workspace.get_poem(saved["poem_id"])["trashed"] is False
    with pytest.raises(WispError) as blocked:
        publications.render(zine["zine_id"])
    assert blocked.value.code == "entity_trashed"
    for kind, path in paths.items():
        assert publications.artifact_path(zine["zine_id"], kind) == path
        assert path.read_bytes() == bytes_before[kind]
    reopened = PublicationStore(WorkspaceStore(workspace.root))
    restored = reopened.restore_zine(zine["zine_id"], expected_trash_revision=1)
    assert restored["state"] == "restored" and restored["trash_revision"] == 2
    assert reopened.list()[0]["trash_revision"] == 2
    assert reopened.render(zine["zine_id"]) == export
    assert table_rows(workspace, ("zine_definitions", "zine_exports", "poem_snapshots")) == before
    with pytest.raises(WispError) as stale:
        reopened.trash_zine(zine["zine_id"], expected_revision=1, expected_trash_revision=0)
    assert stale.value.code == "trash_revision_conflict"


def test_pinned_zine_survives_trashed_poem_and_variant_keeps_parent_lineage(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    parent = workspace.create_poem(**poem_payload())
    variant = workspace.create_poem(**poem_payload("Variant"), variant_of={"poem_id": parent["poem_id"], "revision": 1})
    publications, zine = create_zine(workspace, parent)
    pins = publications.get(zine["zine_id"])["poems"]
    workspace.trash_poem(parent["poem_id"], expected_revision=1, expected_trash_revision=0)
    assert publications.render(zine["zine_id"])["reader_pages"] == 4
    assert publications.get(zine["zine_id"])["poems"] == pins
    assert workspace.get_poem(variant["poem_id"])["lineage"] == variant["lineage"]


def test_delete_during_render_cannot_publish_late_output(tmp_path, monkeypatch):
    import wisp_slice.publishing as publishing
    workspace = WorkspaceStore(tmp_path / "private")
    saved = workspace.create_poem(**poem_payload())
    publications, zine = create_zine(workspace, saved)
    actual_render = publishing.render_publication

    def render_then_delete(record):
        result = actual_render(record)
        publications.trash_zine(zine["zine_id"], expected_revision=1, expected_trash_revision=0)
        return result

    monkeypatch.setattr(publishing, "render_publication", render_then_delete)
    with pytest.raises(WispError) as caught:
        publications.render(zine["zine_id"])
    assert caught.value.code == "entity_trashed"
    assert publications.get(zine["zine_id"])["export"] is None
    assert not (publications.root / zine["zine_id"]).exists()
    assert list(publications.root.glob(".render-*")) == []


def test_new_zine_rechecks_poem_trash_inside_commit_transaction(tmp_path, monkeypatch):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = workspace.create_poem(**poem_payload())
    actual_get = workspace.get_poem_revision

    def get_then_delete(identifier, revision):
        result = actual_get(identifier, revision)
        workspace.trash_poem(identifier, expected_revision=revision, expected_trash_revision=0)
        return result

    monkeypatch.setattr(workspace, "get_poem_revision", get_then_delete)
    publications = PublicationStore(workspace)
    with pytest.raises(WispError) as caught:
        publications.create(title="Blocked late pin", page_size="A5",
                             poems=[{"poem_id": saved["poem_id"], "revision": 1}])
    assert caught.value.code == "entity_trashed"
    assert publications.list() == []


def test_zine_list_filters_trashed_rows_before_500_row_limit(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = workspace.create_poem(**poem_payload())
    publications, visible = create_zine(workspace, saved, "Visible old zine")
    with workspace._write_connection() as connection:
        definition = connection.execute("SELECT definition_json,definition_sha256 FROM zine_definitions WHERE id=?",
                                        (visible["zine_id"],)).fetchone()
        for index in range(500):
            identifier = f"zine-{index:032x}"
            connection.execute("INSERT INTO zine_definitions VALUES (?,?,?,?)",
                               (identifier, definition["definition_json"], definition["definition_sha256"], "2999-01-01"))
            mark_trashed(connection, "zine", identifier, name="Hidden synthetic zine", entity_revision=1,
                         expected_trash_revision=0)
    assert [row["zine_id"] for row in publications.list()] == [visible["zine_id"]]


def test_workspace_v2_upgrade_backup_preserves_every_snapshot_and_publication_row(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = workspace.create_poem(**poem_payload())
    publications, zine = create_zine(workspace, saved)
    publications.render(zine["zine_id"])
    tables = ("poems", "poem_snapshots", "poem_catalog_snapshots", "zine_definitions", "zine_exports")
    before = table_rows(workspace, tables)
    with sqlite3.connect(workspace.database_path) as connection:
        connection.execute("DROP TABLE trash_items")
        connection.execute("UPDATE workspace_meta SET value='2' WHERE key='schema_version'")
        connection.execute("PRAGMA user_version=2")
    reopened = WorkspaceStore(workspace.root)
    assert reopened.list_trash() == []
    backups = list(workspace.root.glob("workspace.schema-v2.*.sqlite3"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as connection:
        assert connection.execute("SELECT value FROM workspace_meta WHERE key='schema_version'").fetchone()[0] == "2"
        assert {table: connection.execute(f"SELECT * FROM {table}").fetchall() for table in tables} == before
    assert table_rows(reopened, tables) == before
    with sqlite3.connect(reopened.database_path) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
    assert PublicationStore(reopened).artifact_path(zine["zine_id"], "reader").exists()


@pytest.mark.parametrize("expected", [-1, True, "0", None])
def test_invalid_trash_revision_never_mutates_poem(tmp_path, expected):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = workspace.create_poem(**poem_payload())
    with pytest.raises(WispError):
        workspace.trash_poem(saved["poem_id"], expected_revision=1, expected_trash_revision=expected)
    assert workspace.list_trash() == []
