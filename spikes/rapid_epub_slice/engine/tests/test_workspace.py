from __future__ import annotations

import hashlib
import sqlite3
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pytest
from fastapi.testclient import TestClient

from wisp_slice.errors import WispError
from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore
from wisp_slice.workspace import WorkspaceStore


def _create_project_session(store: WorkspaceStore):
    project = store.create_project("Night signals")
    session = store.create_session(project["project_id"], "First transmission")
    return project, session


def _poem_payload(*, transformed_text: str) -> dict[str, object]:
    original_text = "\ufeff  Two stars\r\n\talign  here\n\nOrbit 🪐  "
    return {
        "name": "Signal poem",
        "original_text": original_text,
        "transformed_text": transformed_text,
        "occurrences": [
            {
                "occurrence": 1,
                "start": 7,
                "end": 12,
                "original_text": "stars",
                "current_text": "relays",
                "pos": "NOUN",
                "cycle_cursor": 2,
            }
        ],
        "provenance": {
            "active_book_ids": ["book-000000000000000000000000"],
            "probe": "science fiction",
            "replacement": {
                "book_id": "book-000000000000000000000000",
                "paragraph_id": "s0001:p00001",
                "rank": 1,
                "score": 0.875,
            },
        },
        "session_payload": {
            "mode": "transform",
            "selected_occurrence": 1,
            "candidate_cursor_by_occurrence": {"1": 2},
        },
    }


def test_poem_revisions_preserve_exact_text_and_old_snapshots(tmp_path):
    root = tmp_path / "private-workspace"
    store = WorkspaceStore(root)
    project, session = _create_project_session(store)
    first_payload = _poem_payload(
        transformed_text="\ufeff  Two relays\r\n\talign  here\n\nOrbit 🪐  "
    )

    first = store.create_poem(session["session_id"], **first_payload)

    assert first["project_id"] == project["project_id"]
    assert first["revision"] == 1
    assert first["original_text"] == first_payload["original_text"]
    assert first["transformed_text"] == first_payload["transformed_text"]
    assert first["original_sha256"] == hashlib.sha256(
        str(first_payload["original_text"]).encode("utf-8")
    ).hexdigest()
    assert first["occurrences"] == first_payload["occurrences"]
    assert first["provenance"] == first_payload["provenance"]
    assert first["session_payload"] == first_payload["session_payload"]

    second_payload = _poem_payload(
        transformed_text="\ufeff  Two relays\r\n\tconverge  here\n\nOrbit 🪐  "
    )
    second = store.save_poem_revision(
        first["poem_id"],
        expected_revision=1,
        **second_payload,
    )

    assert second["revision"] == 2
    assert second["transformed_text"] == second_payload["transformed_text"]
    historical = store.get_poem_revision(first["poem_id"], 1)
    assert historical == first

    reopened = WorkspaceStore(root).get_poem(first["poem_id"])
    assert reopened == second


def test_stale_poem_and_session_saves_return_revision_conflicts(tmp_path):
    store = WorkspaceStore(tmp_path / "private-workspace")
    _project, session = _create_project_session(store)
    saved_session = store.save_session_snapshot(
        session["session_id"],
        expected_revision=0,
        payload={
            "book_ids": ["book-000000000000000000000000"],
            "probe": "machine dreams",
            "top_k": 7,
            "draft_text": "line one\r\n\r\n  line three",
        },
    )
    assert saved_session["revision"] == 1

    with pytest.raises(WispError) as session_error:
        store.save_session_snapshot(
            session["session_id"],
            expected_revision=0,
            payload={"probe": "stale overwrite"},
        )
    assert session_error.value.code == "entity_revision_conflict"
    assert session_error.value.context == {"expected_revision": 0, "current_revision": 1}

    poem = store.create_poem(
        session["session_id"],
        **_poem_payload(transformed_text="first"),
    )
    with pytest.raises(WispError) as poem_error:
        store.save_poem_revision(
            poem["poem_id"],
            expected_revision=2,
            **_poem_payload(transformed_text="never saved"),
        )
    assert poem_error.value.code == "entity_revision_conflict"
    assert store.get_poem(poem["poem_id"])["transformed_text"] == "first"


def test_concurrent_same_revision_saves_append_exactly_once(tmp_path):
    store = WorkspaceStore(tmp_path / "private-workspace")
    _project, session = _create_project_session(store)
    poem = store.create_poem(
        session["session_id"],
        **_poem_payload(transformed_text="revision one"),
    )

    def save(value: str):
        try:
            result = store.save_poem_revision(
                poem["poem_id"],
                expected_revision=1,
                **_poem_payload(transformed_text=value),
            )
            return ("saved", result["revision"])
        except WispError as exc:
            return (exc.code, exc.context.get("current_revision"))

    with ThreadPoolExecutor(max_workers=2) as executor:
        outcomes = list(executor.map(save, ("branch a", "branch b")))

    assert sorted(outcomes) == [("entity_revision_conflict", 2), ("saved", 2)]
    assert store.get_poem(poem["poem_id"])["revision"] == 2
    with pytest.raises(WispError) as missing:
        store.get_poem_revision(poem["poem_id"], 3)
    assert missing.value.code == "poem_revision_not_found"


def test_workspace_overview_and_cache_library_restore_without_source_epub(tmp_path):
    root = tmp_path / "private-workspace"
    cache = CacheStore(root)
    store = WorkspaceStore(root)
    project, session = _create_project_session(store)
    poem = store.create_poem(
        session["session_id"],
        **_poem_payload(transformed_text="saved poem"),
    )
    book_id = "book-111111111111111111111111"
    cache.save(
        book_id,
        {
            "book_id": book_id,
            "content_sha256": "2" * 64,
            "title": "Synthetic Orbit",
            "authors": ["Test Author"],
            "language": "en",
            "epub_version": "3.0",
            "paragraph_count": 1,
            "chunk_count": 1,
            "word_count": 4,
            "sentence_count": 1,
            "selected_section_ids": ["s0001"],
            "policy_version": "synthetic-policy-v1",
            "model": {"name": "fake", "identity": "fake@test", "dimension": 3},
            "chunking": {"mode": "paragraph", "sentences_per_chunk": 0},
        },
        [
            {
                "id": "s0001:p00001",
                "section_id": "s0001",
                "section_label": "Chapter One",
                "text": "Synthetic cached paragraph only.",
                "source": {"href": "OPS/chapter.xhtml", "block_index": 0},
            }
        ],
        np.asarray([[1.0, 0.0, 0.0]], dtype=np.float32),
    )

    overview = store.snapshot()
    books = cache.list_books()

    assert overview["projects"][0]["project_id"] == project["project_id"]
    assert overview["sessions"][0]["session_id"] == session["session_id"]
    assert overview["poems"][0]["poem_id"] == poem["poem_id"]
    assert books == [cache.get_book_summary(book_id)]
    assert books[0]["restorable"] is True
    assert books[0]["source_epub_required"] is False
    assert books[0]["identity_kind"] == "derived_book_index"
    # Source identity is now explicit for dependency previews; the primary
    # identity remains the derived index ID, never the source content hash.
    assert books[0]["content_sha256"] == "2" * 64
    assert "text" not in books[0]


def test_service_workspace_round_trip_and_sanitized_conflict(tmp_path):
    root = tmp_path / "private-workspace"
    cache = CacheStore(root)

    class WorkspaceEngine:
        def __init__(self):
            self.store = cache

        @staticmethod
        def health():
            return {"status": "ready"}

    client = TestClient(
        create_app(
            WorkspaceEngine(),
            cache_store=cache,
            workspace_store=WorkspaceStore(root),
        )
    )
    project_response = client.post("/v1/projects", json={"name": "API project"})
    assert project_response.status_code == 201
    project_id = project_response.json()["project"]["project_id"]
    session_response = client.post(
        f"/v1/projects/{project_id}/sessions",
        json={"name": "API session"},
    )
    assert session_response.status_code == 201
    session_id = session_response.json()["session"]["session_id"]

    snapshot_response = client.post(
        f"/v1/sessions/{session_id}/snapshots",
        json={
            "expected_revision": 0,
            "payload": {
                "selected_book_ids": ["book-000000000000000000000000"],
                "probe": "science fiction",
                "probe_results": {"ranks": [1, 2]},
                "draft": "  exact\r\n\r\ntext  ",
            },
        },
    )
    assert snapshot_response.status_code == 201
    assert snapshot_response.json()["session"]["revision"] == 1
    assert snapshot_response.json()["snapshot"]["payload"]["draft"] == "  exact\r\n\r\ntext  "

    payload = _poem_payload(transformed_text="  API\r\n\r\npoem 🪐  ")
    poem_response = client.post(f"/v1/sessions/{session_id}/poems", json=payload)
    assert poem_response.status_code == 201
    poem = poem_response.json()["poem"]
    assert poem["transformed_text"] == payload["transformed_text"]

    overview = client.get("/v1/workspace").json()
    assert set(overview) == {"projects", "sessions", "poems", "books"}
    assert overview["poems"][0]["poem_id"] == poem["poem_id"]
    assert client.get(f"/v1/poems/{poem['poem_id']}").json()["poem"] == poem

    conflict = client.post(
        f"/v1/poems/{poem['poem_id']}/revisions",
        json={"expected_revision": 7, **payload},
    )
    assert conflict.status_code == 409
    assert conflict.json()["detail"]["code"] == "entity_revision_conflict"
    assert conflict.json()["detail"]["context"] == {
        "expected_revision": 7,
        "current_revision": 1,
    }


def test_unsupported_workspace_schema_is_left_unchanged(tmp_path):
    root = tmp_path / "private-workspace"
    root.mkdir()
    database_path = root / "workspace.sqlite3"
    connection = sqlite3.connect(database_path)
    connection.execute("CREATE TABLE workspace_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    connection.execute("INSERT INTO workspace_meta VALUES ('schema_version', '999')")
    connection.commit()
    connection.close()

    with pytest.raises(WispError) as error:
        WorkspaceStore(root).list_projects()

    assert error.value.code == "workspace_schema_unsupported"
    check = sqlite3.connect(database_path)
    tables = {
        row[0]
        for row in check.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
    }
    check.close()
    assert tables == {"workspace_meta"}


def test_tampered_saved_text_is_refused_instead_of_restored(tmp_path):
    root = tmp_path / "private-workspace"
    store = WorkspaceStore(root)
    _project, session = _create_project_session(store)
    poem = store.create_poem(
        session["session_id"],
        **_poem_payload(transformed_text="verified text"),
    )

    connection = sqlite3.connect(store.database_path)
    connection.execute("DROP TRIGGER poem_snapshots_no_update")
    connection.execute(
        "UPDATE poem_snapshots SET transformed_text = ? WHERE poem_id = ? AND revision = 1",
        ("tampered text", poem["poem_id"]),
    )
    connection.commit()
    connection.close()

    with pytest.raises(WispError) as error:
        WorkspaceStore(root).get_poem(poem["poem_id"])

    assert error.value.code == "workspace_corrupt"
