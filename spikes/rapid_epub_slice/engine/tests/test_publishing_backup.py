"""Publishing evidence survives relocation and refuses corrupt canonical records."""
import hashlib
import sqlite3

import pytest

from wisp_slice.data_operations import DataOperationGate
from wisp_slice.errors import WispError
from wisp_slice.publishing_studio import PublishingStudio
from wisp_slice.runtime import preflight_schemas
from wisp_slice.workspace import WorkspaceStore
from wisp_slice.workspace_backup import WorkspaceBackup

from .test_publishing import poem


def saved_studio(tmp_path, *, preview=False):
    workspace = WorkspaceStore(tmp_path / "source")
    saved = poem(workspace, text="  River\tlight\r\n\r\nreturns  \n")
    studio = PublishingStudio(workspace)
    pins = [{"poem_id": saved["poem_id"], "revision": saved["revision"]}]
    draft = studio.save("draft", {"name": "Invented edition", "expected_revision": 0,
        "idempotency_key": "publication-backup-draft", "definition": {
            "title": "River light", "page_size": "A5", "poems": pins,
            "editorial": {"creator": "Invented author", "introduction": "An invented opening."}}})
    collection = studio.save("collection", {"name": "Exact revisions", "expected_revision": 0,
        "idempotency_key": "publication-backup-collection", "poems": pins})
    template = studio.save("template", {"name": "Quiet pages", "expected_revision": 0,
        "idempotency_key": "publication-backup-template", "layout": {"settings": {"theme": "print"}}})
    frozen = studio.freeze(draft["draft_id"], {"expected_revision": draft["revision"],
                                            "idempotency_key": "publication-backup-freeze"})
    view = studio.preview(frozen["zine_id"], frozen["definition_sha256"]) if preview else None
    return studio, draft, collection, template, frozen, view


def test_publication_backup_restores_exact_draft_collection_template_and_previews(tmp_path):
    studio, draft, collection, template, frozen, preview = saved_studio(tmp_path, preview=True)
    assert studio.publications.get(frozen["zine_id"])["export"] is None
    preflight_schemas(studio.workspace.root)
    backups = WorkspaceBackup(studio.workspace.root, DataOperationGate())
    backup = backups.create(backup_id="backup-" + "c" * 32, name="Publication evidence")
    destination = tmp_path / "relocated"
    backups.restore(backup["archive_path"], destination=str(destination),
                    expected_manifest_sha256=backup["manifest_sha256"])
    restored = PublishingStudio(WorkspaceStore(destination))
    assert restored.get("draft", draft["draft_id"]) == draft
    assert restored.get("collection", collection["collection_id"]) == collection
    assert restored.get("template", template["template_id"]) == template
    assert restored.get_preview(frozen["zine_id"]) == preview
    for page in preview["pages"]:
        path = restored.page_path(frozen["zine_id"], page["number"])
        assert path.resolve().is_relative_to(destination.resolve())
        assert hashlib.sha256(path.read_bytes()).hexdigest() == page["sha256"]
    exported = restored.export(frozen["zine_id"], preview["preview_sha256"])
    reader = restored.publications.artifact_path(frozen["zine_id"], "reader")
    assert hashlib.sha256(reader.read_bytes()).hexdigest() == preview["reader_sha256"]
    assert exported["preview_sha256"] == preview["preview_sha256"]
    # Restored export must not publish or otherwise mutate the original workspace.
    assert studio.publications.get(frozen["zine_id"])["export"] is None


@pytest.mark.parametrize("table,column", [("publishing_revisions", "payload"),
                                          ("publishing_requests", "payload"),
                                          ("zine_previews", "manifest_json")])
def test_publication_backup_refuses_corrupt_evidence(tmp_path, table, column):
    studio, *_ = saved_studio(tmp_path, preview=table == "zine_previews")
    with studio.workspace._write_connection() as connection:
        connection.execute(f"DROP TRIGGER {table}_no_update")
        connection.execute(f"UPDATE {table} SET {column}='{{}}'")
    with pytest.raises(WispError) as failure:
        WorkspaceBackup(studio.workspace.root, DataOperationGate()).create(
            backup_id="backup-" + "d" * 32, name="Damaged publication")
    assert failure.value.code == "backup_record_corrupt"


def test_incomplete_publishing_schema_refused_before_any_writes(tmp_path):
    studio, *_ = saved_studio(tmp_path)
    database = studio.workspace.database_path
    with sqlite3.connect(database) as connection:
        connection.execute("DROP TABLE publishing_current")
    before = database.read_bytes()
    with pytest.raises(WispError) as failure:
        preflight_schemas(studio.workspace.root)
    assert failure.value.code == "workspace_schema_unsupported"
    assert database.read_bytes() == before
