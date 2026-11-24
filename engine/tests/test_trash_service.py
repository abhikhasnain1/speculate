from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from wisp_slice.service import create_app
from .test_engine import build_engine
from .test_service_library import client_fixture, import_and_review


def preview(client, kind, identifier):
    response = client.post(f"/v1/trash/{kind}/{identifier}/preview", json={})
    assert response.status_code == 200, response.text
    return response.json()


def discard(client, kind, identifier):
    details = preview(client, kind, identifier)
    response = client.post(f"/v1/trash/{kind}/{identifier}", json={key: details[key] for key in ("expected_revision", "expected_trash_revision")})
    assert response.status_code == 200, response.text
    return response.json()["item"]


def restore(client, kind, identifier, revision):
    response = client.post(f"/v1/trash/{kind}/{identifier}/restore", json={"expected_trash_revision": revision})
    assert response.status_code == 200, response.text
    return response.json()["item"]


def snapshot(value):
    return {key: data for key, data in value.items() if key not in ("trashed", "trash_revision")}


def corpus(client, engine, tmp_path):
    source, review = import_and_review(client, tmp_path)
    library = client.app.state.library_store
    index = engine.index_sources(library, [review])["books"][0]
    embedding = library.save_embedding("Invented lens", [index["book_id"]])
    poem = client.app.state.workspace_store.create_poem(name="Invented poem", original_text="moon\n", transformed_text="signal\n",
        provenance={"book_id": index["book_id"]}, occurrences=[], session_payload={},
        embedding_snapshot={"embedding_ids": [embedding["embedding_id"]], "members": [source]})
    zine = client.app.state.publication_store.create(title="Invented zine", page_size="A5", poems=[{"poem_id": poem["poem_id"], "revision": 1}])
    return source, index, embedding, poem, zine


def test_all_entity_trash_restore_is_visible_and_preserves_exact_dependencies(tmp_path):
    client, engine, _ = client_fixture(tmp_path)
    source, index, embedding, poem, zine = corpus(client, engine, tmp_path)
    library = client.app.state.library_store
    group = library.create_group("Invented poems", "poem", member_ids=[poem["poem_id"]])
    publications = client.app.state.publication_store
    publications.render(zine["zine_id"])
    pdf = publications.artifact_path(zine["zine_id"], "reader")
    pdf_bytes = pdf.read_bytes()
    source_path = Path(source["source_path"])
    source_bytes = source_path.read_bytes()
    original = tmp_path / "Invented One.epub"
    details = preview(client, "poem", poem["poem_id"])
    assert details["dependent_counts"]["saved_zines"] == 1
    assert details["dependent_counts"]["groups"] == 1
    assert "moon" not in str(details) and "signal" not in str(details)
    cases = [("source", source["source_id"], "sources"), ("embedding", embedding["embedding_id"], "embeddings"),
             ("poem", poem["poem_id"], "poems"), ("zine", zine["zine_id"], "zines"), ("group", group["group_id"], "groups")]
    for kind, identifier, bucket in cases:
        entry = discard(client, kind, identifier)
        assert entry["state"] == "trashed"
        assert client.get("/v1/library").json()[bucket] == []
    assert not source_path.exists()
    assert original.read_bytes() == source_bytes
    assert pdf.read_bytes() == pdf_bytes
    assert library.cache.load(index["book_id"]).metadata["book_id"] == index["book_id"]
    assert snapshot(client.get(f"/v1/poems/{poem['poem_id']}/revisions/1").json()["poem"]) == snapshot(poem)
    assert publications.get(zine["zine_id"])["poems"][0] == poem
    assert client.post("/v1/library/sources/import", json={"path": str(original)}).status_code == 409
    # A fresh service sees the same trash, and restoring never changes snapshots.
    reopened = TestClient(create_app(build_engine(tmp_path)[0]))
    assert len(reopened.get("/v1/trash").json()["items"]) == 5
    for kind, identifier, bucket in cases:
        restored = restore(reopened, kind, identifier, 1)
        assert restored["state"] == "restored"
        assert reopened.get("/v1/library").json()[bucket]
    assert reopened.get("/v1/trash").json()["items"] == []
    assert source_path.read_bytes() == source_bytes
    assert snapshot(reopened.get(f"/v1/poems/{poem['poem_id']}/revisions/1").json()["poem"]) == snapshot(poem)
    assert pdf.read_bytes() == pdf_bytes


def test_preview_checks_all_revisions_and_does_not_mutate(tmp_path):
    client, engine, _ = client_fixture(tmp_path)
    source, index, embedding, poem, zine = corpus(client, engine, tmp_path)
    workspace = client.app.state.workspace_store
    workspace.save_poem_revision(poem["poem_id"], expected_revision=1, name="Later", original_text="new", transformed_text="new",
        occurrences=[], provenance={}, session_payload={}, embedding_snapshot={})
    before = client.get("/v1/library").json()
    details = preview(client, "source", source["source_id"])
    assert details["dependent_counts"]["saved_poems"] == 1
    assert details["dependent_counts"]["saved_embeddings"] == 1
    assert details["dependent_counts"]["saved_zines"] == 1
    assert details["dependent_counts"]["managed_copies"] == 1
    assert client.get("/v1/trash").json()["items"] == []
    assert client.get("/v1/library").json() == before


def test_stale_preview_aba_and_restored_poem_preserve_revision(tmp_path):
    client, _, _ = client_fixture(tmp_path)
    poem = client.app.state.workspace_store.create_poem(name="Invented", original_text="a", transformed_text="a", occurrences=[], provenance={}, session_payload={})
    identifier = poem["poem_id"]
    old = preview(client, "poem", identifier)
    entry = discard(client, "poem", identifier)
    restore(client, "poem", identifier, entry["trash_revision"])
    path = f"/v1/trash/poem/{identifier}"
    assert client.post(path, json={key: old[key] for key in ("expected_revision", "expected_trash_revision")}).status_code == 409
    assert client.get(f"/v1/poems/{identifier}").json()["poem"]["revision"] == 1
    current = preview(client, "poem", identifier)
    client.app.state.workspace_store.update_poem_metadata(identifier, expected_revision=1, title="Revised", authors=[], metadata={})
    assert client.post(path, json={key: current[key] for key in ("expected_revision", "expected_trash_revision")}).status_code == 409


def test_trashed_lens_is_not_available_for_new_load_or_probe(tmp_path):
    client, engine, _ = client_fixture(tmp_path)
    source, index, embedding, _, _ = corpus(client, engine, tmp_path)
    discard(client, "embedding", embedding["embedding_id"])
    assert client.get(f"/v1/library/embeddings/{embedding['embedding_id']}").status_code == 409
    request = {"book_ids": [index["book_id"]], "probe": "invented", "embedding_id": embedding["embedding_id"]}
    assert client.post("/v1/probes/run", json=request).status_code == 409
    request.pop("embedding_id")
    assert client.post("/v1/probes/run", json=request).status_code == 200


@pytest.mark.parametrize("body", [{}, {"expected_revision": 1}, {"expected_revision": True, "expected_trash_revision": 0},
                                  {"expected_revision": 1, "expected_trash_revision": 0.0},
                                  {"expected_revision": 1, "expected_trash_revision": 0, "path": "arbitrary"}])
def test_delete_requires_strict_revision_and_never_accepts_paths(tmp_path, body):
    client, _, _ = client_fixture(tmp_path)
    assert client.post("/v1/trash/poem/poem-" + "0" * 32, json=body).status_code == 422
    assert client.get("/v1/trash").json()["items"] == []


def test_invalid_kind_id_and_restore_are_rejected_without_catalog_changes(tmp_path):
    client, _, _ = client_fixture(tmp_path)
    assert client.post("/v1/trash/anything/id/preview", json={}).status_code == 422
    assert client.post("/v1/trash/poem/bad/preview", json={}).status_code in (400, 422)
    assert client.post("/v1/trash/poem/poem-" + "0" * 32 + "/restore", json={"expected_trash_revision": 1}).status_code in (404, 409)
    assert client.get("/v1/trash").json()["items"] == []


def test_service_registration_is_lazy_and_does_not_open_default_data(tmp_path, monkeypatch):
    from wisp_slice.library import LibraryStore
    from wisp_slice.workspace import WorkspaceStore
    engine, _ = build_engine(tmp_path)
    def forbidden(*args, **kwargs):
        raise AssertionError("Service registration must not open or migrate storage")
    monkeypatch.setattr(LibraryStore, "_connection", forbidden)
    monkeypatch.setattr(WorkspaceStore, "_ensure_schema", forbidden)
    app = create_app(engine)
    assert app.state.engine is engine
