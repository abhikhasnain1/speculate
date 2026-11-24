from copy import deepcopy
import hashlib
import json
from pathlib import Path
import sqlite3
import stat
import zipfile

import pytest

from wisp_slice.candidate_store import CandidateStore
from wisp_slice.data_operations import DataOperationGate
from wisp_slice.errors import WispError
from wisp_slice.library import LibraryStore
from wisp_slice.storage import CacheStore
from wisp_slice.workspace import WorkspaceStore
from wisp_slice.workspace_backup import WorkspaceBackup

from .test_candidate_store import DRAFT, draft_request, retrieval
from .test_library import setup_library, add_book, review
from .test_analysis import build, cache_book, request

BACKUP = "backup-" + "b" * 32


def test_backup_restore_exact_history_relocated_sources_and_vectors(tmp_path):
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    indexed = engine.index_sources(library, [review(library, source)])
    root = engine.store.root
    workspace = WorkspaceStore(root)
    project = workspace.create_project("Invented project")
    session = workspace.create_session(project["project_id"], "Signals")
    snap = workspace.save_session_snapshot(session["session_id"], expected_revision=0, payload={"editor_text": "  untouched\r\n"})
    draft = CandidateStore(root).save_draft(DRAFT, draft_request())
    with sqlite3.connect(library.database_path) as connection:
        source_history = connection.execute("SELECT * FROM library_revisions WHERE kind='source'").fetchall()
    backup = WorkspaceBackup(root, DataOperationGate())
    saved = backup.create(backup_id=BACKUP, name="Private snapshot")
    destination = tmp_path / "restored-new"
    report = backup.restore(saved["archive_path"], destination=str(destination), expected_manifest_sha256=saved["manifest_sha256"])
    assert report["status"] == "restored"
    restored_library = LibraryStore(destination)
    assert restored_library.source_path(source["source_id"]).parent == destination / "library" / "Books"
    assert restored_library.get_source(source["source_id"])["revision"] == source["revision"] + 1
    with sqlite3.connect(restored_library.database_path) as connection:
        assert connection.execute("SELECT * FROM library_revisions WHERE kind='source' AND revision=1").fetchall() == source_history
    assert CandidateStore(destination).get("draft", DRAFT) == draft
    assert WorkspaceStore(destination).get_session(session["session_id"])["latest_snapshot"] == snap
    book_id = indexed["books"][0]["book_id"]
    assert CacheStore(destination).artifact_checksums(book_id) == engine.store.artifact_checksums(book_id)
    assert library.get_source(source["source_id"])["revision"] == 1
    with pytest.raises(WispError) as error:
        backup.restore(saved["archive_path"], destination=str(destination))
    assert error.value.code == "backup_destination_exists"


def test_partial_backup_discloses_omissions_and_preserves_frozen_research(tmp_path):
    analysis, cache = build(tmp_path)
    book_id = cache_book(cache)
    experiment = analysis.run(request([book_id]))
    library = LibraryStore(cache.root)
    _, source = add_book(tmp_path, library)
    backup = WorkspaceBackup(cache.root, DataOperationGate())
    saved = backup.create(backup_id=BACKUP, name="Without inputs", include_sources=False, include_vectors=False)
    assert saved["omitted_counts"] == {"sources": 1, "vectors": 1}
    destination = tmp_path / "partial"
    backup.restore(saved["archive_path"], destination=str(destination))
    assert not (destination / "books" / book_id / "vectors.npy").exists()
    assert not LibraryStore(destination).get_source(source["source_id"])["available"]
    from wisp_slice.experiments import ExperimentStore
    assert ExperimentStore(destination).get(experiment["experiment_id"])["runs"] == experiment["runs"]


def test_backup_gate_and_pending_jobs_refuse_incoherent_snapshot(tmp_path):
    gate = DataOperationGate()
    backup = WorkspaceBackup(tmp_path / "root", gate)
    with gate.operation(), pytest.raises(WispError) as error:
        backup.create(backup_id=BACKUP, name="Busy")
    assert error.value.code == "workspace_busy"
    backup.pending_jobs = lambda: 1
    with pytest.raises(WispError) as error:
        backup.create(backup_id=BACKUP, name="Pending")
    assert error.value.code == "backup_jobs_pending"


def test_archive_corruption_and_future_database_schema_are_rejected(tmp_path):
    root = tmp_path / "root"
    CandidateStore(root).save_draft(DRAFT, draft_request())
    backup = WorkspaceBackup(root, DataOperationGate())
    saved = backup.create(backup_id=BACKUP, name="Verified")
    original = Path(saved["archive_path"])
    changed = tmp_path / "changed.wispbundle"
    with zipfile.ZipFile(original) as incoming, zipfile.ZipFile(changed, "w") as outgoing:
        for info in incoming.infolist():
            content = incoming.read(info)
            if info.filename.startswith("files/"):
                content = b"x" + content[1:]
            outgoing.writestr(info, content)
    with pytest.raises(WispError):
        backup.restore(changed, destination=str(tmp_path / "must-not-exist"))
    assert not (tmp_path / "must-not-exist").exists()
    with sqlite3.connect(root / "candidate.sqlite3") as connection:
        connection.execute("PRAGMA user_version=999")
    with pytest.raises(WispError) as error:
        backup.create(backup_id="backup-" + "c" * 32, name="Too new")
    assert error.value.code == "backup_schema_incompatible"


@pytest.mark.parametrize("member", ["../escape", "/absolute", "files/../escape", "files/books/C:/evil", "files/books/evil\\nested", "files/books/CON.txt", "files/books/name."])
def test_archive_path_traversal_and_windows_aliases_rejected(tmp_path, member):
    archive = tmp_path / "unsafe.zip"
    with zipfile.ZipFile(archive, "w") as bundle:
        bundle.writestr(member, b"invented")
    with pytest.raises(WispError):
        WorkspaceBackup(tmp_path / "root", DataOperationGate()).verify(archive)


def test_zip_symlink_and_case_collisions_rejected(tmp_path):
    for index, symlink in enumerate((True, False)):
        archive = tmp_path / f"unsafe-{index}.zip"
        with zipfile.ZipFile(archive, "w") as bundle:
            item = zipfile.ZipInfo("files/books/target")
            if symlink:
                item.create_system = 3
                item.external_attr = (stat.S_IFLNK | 0o777) << 16
            bundle.writestr(item, b"invented")
            if not symlink:
                bundle.writestr("files/books/TARGET", b"duplicate")
        with pytest.raises(WispError):
            WorkspaceBackup(tmp_path / "root", DataOperationGate()).verify(archive)


def test_backup_external_destination_and_cancellation_cleanup(tmp_path):
    root = tmp_path / "root"
    CandidateStore(root).save_draft(DRAFT, draft_request())
    destination = tmp_path / "external.wispbundle"
    backup = WorkspaceBackup(root, DataOperationGate())
    saved = backup.create(backup_id=BACKUP, name="External", destination=str(destination))
    assert saved["archive_path"] == str(destination)
    assert backup.verify(destination)["status"] == "verified"
    def cancel():
        raise WispError("analysis_cancelled", "Cancelled")
    with pytest.raises(WispError):
        backup.restore(destination, destination=str(tmp_path / "cancelled-restore"), check=cancel)
    assert not (tmp_path / "cancelled-restore").exists()
    assert not list(tmp_path.glob(".wisp-restore-*"))
    assert destination.exists()


def test_published_archive_checkpoint_is_verified_and_reused_without_overwrite(tmp_path):
    root = tmp_path / "root"
    CandidateStore(root).save_draft(DRAFT, draft_request())
    backup = WorkspaceBackup(root, DataOperationGate())
    destination = tmp_path / "external.wispbundle"
    first = backup.create(backup_id=BACKUP, name="Interrupted receipt", destination=str(destination))
    before = destination.read_bytes()
    second = backup.create(backup_id=BACKUP, name="Interrupted receipt", destination=str(destination))
    assert second["reused_verified_archive"]
    assert second["archive_sha256"] == first["archive_sha256"]
    assert destination.read_bytes() == before
    with pytest.raises(WispError) as error:
        backup.create(backup_id="backup-" + "c" * 32, name="Different", destination=str(destination))
    assert error.value.code == "backup_destination_exists"
    assert destination.read_bytes() == before


def test_backup_checks_original_record_checksums_not_only_archive_bytes(tmp_path):
    root = tmp_path / "root"
    store = CandidateStore(root)
    store.save_draft(DRAFT, draft_request())
    with sqlite3.connect(store.database_path) as connection:
        connection.execute("DROP TRIGGER workflow_revisions_no_update")
        connection.execute("UPDATE workflow_revisions SET payload=replace(payload,'Unsent signal','Tampered data')")
    with pytest.raises(WispError) as error:
        WorkspaceBackup(root, DataOperationGate()).create(backup_id=BACKUP, name="Must reject")
    assert error.value.code == "backup_record_corrupt"
    assert not list((root / "backups").glob("*.wispbundle"))


def test_restore_source_trash_saved_embedding_and_publication_artifacts(tmp_path):
    from wisp_slice.engine import WispEngine
    from wisp_slice.publishing import PublicationStore
    from .test_publishing import poem
    from .test_engine import FakeEmbedder, FakeCandidates
    engine, _, library = setup_library(tmp_path)
    _, source = add_book(tmp_path, library)
    indexed = engine.index_sources(library, [review(library, source)])
    embedding = library.save_embedding("Frozen collection", [indexed["books"][0]["book_id"]])
    workspace = WorkspaceStore(engine.store.root)
    saved_poem = poem(workspace)
    publications = PublicationStore(workspace)
    zine = publications.create(title="Print history", page_size="A6", poems=[{"poem_id": saved_poem["poem_id"], "revision": 1}])
    exported = publications.render(zine["zine_id"])
    pdf = publications.artifact_path(zine["zine_id"], "reader").read_bytes()
    trash = library.trash_source(source["source_id"], expected_revision=source["revision"], expected_trash_revision=0)
    assert trash["state"] == "trashed"
    backup = WorkspaceBackup(engine.store.root, DataOperationGate())
    archive = backup.create(backup_id=BACKUP, name="Exact source and print history")
    destination = tmp_path / "restored"
    report = backup.restore(archive["archive_path"], destination=str(destination))
    assert report["relocation"]["trash_journals_relocated"] == 1
    restored = LibraryStore(destination)
    restored.restore_source(source["source_id"], expected_trash_revision=trash["trash_revision"])
    assert restored.source_path(source["source_id"]).is_file()
    assert restored.get_embedding(embedding["embedding_id"], verify=True)["members"] == embedding["members"]
    new_engine = WispEngine(store=CacheStore(destination), embedder=FakeEmbedder(), pos_extractor=FakeCandidates())
    assert new_engine.index_sources(restored, [review(restored, restored.get_source(source["source_id"]))])["books"][0]["book_id"] == indexed["books"][0]["book_id"]
    restored_publications = PublicationStore(WorkspaceStore(destination))
    assert restored_publications.artifact_path(zine["zine_id"], "reader").read_bytes() == pdf
    assert restored_publications.render(zine["zine_id"]) == exported
    assert restored_publications.get(zine["zine_id"])["poems"][0] == saved_poem


def test_pre_migration_database_snapshots_are_preserved(tmp_path):
    root = tmp_path / "root"
    workspace = WorkspaceStore(root)
    workspace.create_project("Old history")
    path = root / ("workspace.schema-v3." + "e" * 32 + ".sqlite3")
    with sqlite3.connect(workspace.database_path) as original, sqlite3.connect(path) as copied:
        original.backup(copied)
    backup = WorkspaceBackup(root, DataOperationGate())
    saved = backup.create(backup_id=BACKUP, name="Schema history")
    manifest = backup.verify(saved["archive_path"])["manifest"]
    assert path.name in [item["path"] for item in manifest["files"]]
