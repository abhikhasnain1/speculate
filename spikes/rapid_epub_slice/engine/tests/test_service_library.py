from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from wisp_slice.service import create_app

from .helpers import make_epub, standard_sections
from .test_engine import build_engine


def client_fixture(tmp_path):
    engine, embedder = build_engine(tmp_path)
    return TestClient(create_app(engine)), engine, embedder


def import_and_review(client, tmp_path, title="Invented One"):
    original = make_epub(tmp_path / f"{title}.epub", standard_sections(), title=title)
    response = client.post("/v1/library/sources", json={"path": str(original)})
    assert response.status_code == 201, response.text
    source = response.json()["source"]
    inspection = client.post(f"/v1/library/sources/{source['source_id']}/inspect").json()
    reviewed = {"source_id": source["source_id"],
                "selected_section_ids": [row["id"] for row in inspection["sections"] if row["selected_by_default"]],
                "expected_inspection_id": inspection["book"]["inspection_id"]}
    return source, reviewed


def test_source_metadata_conflicts_and_safe_managed_reveal_api(tmp_path):
    client, _, _ = client_fixture(tmp_path)
    source, _ = import_and_review(client, tmp_path)
    source_id = source["source_id"]
    payload = {"title": "Curated title", "authors": ["One", "Two"], "metadata": {"eras": ["past", "future"]}, "expected_revision": 1}
    response = client.put(f"/v1/library/sources/{source_id}", json=payload)
    assert response.status_code == 200, response.text
    assert response.json()["source"]["metadata"] == {"eras": ["past", "future"]}
    assert client.put(f"/v1/library/sources/{source_id}", json=payload).status_code == 409
    revealed = client.get(f"/v1/library/sources/{source_id}/source")
    assert revealed.status_code == 200
    assert Path(revealed.json()["path"]).parent.name == "Books"
    assert client.get("/v1/library/sources/not-an-id/source").status_code == 400
    Path(source["source_path"]).write_bytes(b"user replaced source bytes")
    assert client.get(f"/v1/library/sources/{source_id}/source").status_code == 409
    snapshot = client.post("/v1/library/refresh").json()
    assert all(key in snapshot for key in ("sources", "embeddings", "poems", "groups", "zines"))


def test_group_review_api_preflight_uniform_chunk_and_explicit_saved_embedding(tmp_path):
    client, engine, embedder = client_fixture(tmp_path)
    first, review_first = import_and_review(client, tmp_path)
    second, review_second = import_and_review(client, tmp_path, "Invented Two")
    group_response = client.post("/v1/library/groups", json={"name": "Paired library", "entity_type": "book",
                                                            "member_ids": [first["source_id"], second["source_id"]]})
    assert group_response.status_code == 201, group_response.text
    group = group_response.json()["group"]
    endpoint = f"/v1/library/groups/{group['group_id']}/index"
    missing = client.post(endpoint, json={"expected_revision": 1, "sources": [review_first], "sentences_per_chunk": 2})
    assert missing.status_code == 409
    stale = {**review_second, "expected_inspection_id": "inspection-" + "0" * 20}
    assert client.post(endpoint, json={"expected_revision": 1, "sources": [review_first, stale], "sentences_per_chunk": 2}).status_code == 409
    assert embedder.document_calls == 0
    indexed = client.post(endpoint, json={"expected_revision": 1, "sources": [review_first, review_second], "sentences_per_chunk": 2})
    assert indexed.status_code == 200, indexed.text
    results = indexed.json()
    ids = [book["book_id"] for book in results["books"]]
    assert all(book["chunking"]["sentences_per_chunk"] == 2 for book in results["books"])
    assert client.get("/v1/library/embeddings").json()["embeddings"] == []
    assert client.post("/v1/library/embeddings/coverage", json={"book_ids": ids}).json()["unsaved_book_ids"] == ids
    response = client.post("/v1/library/embeddings", json={"name": "Saved pair", "book_ids": ids, "group_id": group["group_id"], "expected_group_revision": 1})
    assert response.status_code == 201, response.text
    saved = response.json()["embedding"]
    assert client.get(f"/v1/library/embeddings/{saved['embedding_id']}").status_code == 200
    assert client.post("/v1/library/embeddings/coverage", json={"book_ids": ids}).json()["unsaved_book_ids"] == []
    metadata_path = engine.store._book_dir(ids[0]) / "metadata.json"
    metadata_path.write_text(metadata_path.read_text(encoding="utf-8") + " ", encoding="utf-8")
    assert client.get(f"/v1/library/embeddings/{saved['embedding_id']}").status_code == 409
    assert client.post("/v1/library/embeddings/coverage", json={"book_ids": ids}).json()["invalid_embedding_ids"] == [saved["embedding_id"]]


def test_retrieval_scope_api_and_32_book_validation(tmp_path):
    client, engine, _ = client_fixture(tmp_path)
    sources = [import_and_review(client, tmp_path, title)[1] for title in ("Invented One", "Invented Two")]
    result = engine.index_sources(client.app.state.library_store, sources)
    ids = [book["book_id"] for book in result["books"]]
    separate = client.post("/v1/probes/run", json={"book_ids": ids, "probe": "red", "top_k": 2, "retrieval_mode": "per_book"})
    combined = client.post("/v1/probes/run", json={"book_ids": ids, "probe": "red", "top_k": 2, "retrieval_mode": "combined"})
    assert separate.status_code == combined.status_code == 200
    assert sum(len(book["matches"]) for book in separate.json()["books"]) == 4
    assert sum(len(book["matches"]) for book in combined.json()["books"]) == 2
    assert client.post("/v1/probes/run", json={"book_ids": [ids[0]] * 32, "probe": "red"}).status_code == 200
    assert client.post("/v1/probes/run", json={"book_ids": [ids[0]] * 33, "probe": "red"}).status_code == 422
    assert client.post("/v1/probes/run", json={"book_ids": ids, "probe": "red", "retrieval_mode": "hidden"}).status_code == 422


def test_standalone_poem_metadata_variants_and_gallery_group_api(tmp_path):
    client, _, _ = client_fixture(tmp_path)
    exact = "\tAn invented star.\r\n\r\n  Another line… 👩‍🚀\n"
    payload = {"name": "Standalone", "original_text": exact, "transformed_text": exact,
               "authors": ["First author", "Second author"], "metadata": {"cycle": ["night", "space"]},
               "occurrences": [], "provenance": {}, "session_payload": {},
               "embedding_snapshot": {"saved_embedding_ids": [], "working_book_ids": []}}
    response = client.post("/v1/poems", json=payload)
    assert response.status_code == 201, response.text
    poem = response.json()["poem"]
    assert poem["original_text"] == exact
    update = client.post(f"/v1/poems/{poem['poem_id']}/metadata", json={"title": "Retitled", "authors": ["First author"], "metadata": {"cycle": "day"}, "expected_revision": 1})
    assert update.status_code == 201, update.text
    historical = client.get(f"/v1/poems/{poem['poem_id']}/revisions/1").json()["poem"]
    assert historical["name"] == "Standalone"
    assert historical["metadata"]["cycle"] == ["night", "space"]
    assert historical["original_text"] == exact
    variant = client.post("/v1/poems", json={**payload, "name": "Variant", "variant_of": {"poem_id": poem["poem_id"], "revision": 1}})
    assert variant.status_code == 201, variant.text
    assert variant.json()["poem"]["poem_id"] != poem["poem_id"]
    group = client.post("/v1/library/groups", json={"name": "Night poems", "entity_type": "poem", "filters": [{"field": "cycle", "operator": "equals", "value": "night"}]}).json()["group"]
    members = client.get(f"/v1/library/groups/{group['group_id']}/members").json()["members"]
    assert [row["poem_id"] for row in members] == [variant.json()["poem"]["poem_id"]]


def test_fixture_optional_source_seeding_keeps_legacy_default(tmp_path):
    from .fixture_service import build_fixture_app

    legacy = TestClient(build_fixture_app(tmp_path / "legacy"))
    assert len(legacy.get("/v1/books").json()["books"]) == 1
    assert legacy.get("/v1/library").json()["sources"] == []
    seeded = TestClient(build_fixture_app(tmp_path / "seeded", seed_library=True))
    sources = seeded.get("/v1/library").json()["sources"]
    assert len(sources) == 2
    assert all(source["available"] for source in sources)
    assert len(seeded.get("/v1/books").json()["books"]) == 1
    assert seeded.get("/v1/library/embeddings").json()["embeddings"] == []


def test_zine_http_pins_history_renders_print_and_verifies_artifacts(tmp_path):
    client, _, _ = client_fixture(tmp_path)
    response = client.post("/v1/poems", json={"name": "Print source", "authors": ["Invented Author"],
                                             "original_text": "  A relay listens.\n\nThe moon replies.\n",
                                             "transformed_text": "  A nebula listens.\n\nThe moon replies.\n"})
    assert response.status_code == 201, response.text
    poem = response.json()["poem"]
    too_many = client.post("/v1/zines", json={"title": "Over-limit proof", "page_size": "A6",
                                             "poems": [{"poem_id": poem["poem_id"], "revision": 1}] * 51})
    assert too_many.status_code == 422
    assert client.get("/v1/zines").json()["zines"] == []
    created = client.post("/v1/zines", json={"title": "Invented Session Zine", "page_size": "A6",
                                            "poems": [{"poem_id": poem["poem_id"], "revision": 1}]})
    assert created.status_code == 201, created.text
    zine_id = created.json()["zine"]["zine_id"]
    assert client.get(f"/v1/zines/{zine_id}/artifacts/reader").status_code == 404
    metadata_update = client.post(f"/v1/poems/{poem['poem_id']}/metadata", json={"title": "Later title", "authors": [], "metadata": {}, "expected_revision": 1})
    assert metadata_update.status_code == 201
    pinned = client.get(f"/v1/zines/{zine_id}").json()["zine"]["poems"][0]
    assert pinned["name"] == "Print source"
    assert pinned["revision"] == 1
    rendered = client.post(f"/v1/zines/{zine_id}/render")
    assert rendered.status_code == 200, rendered.text
    artifacts = rendered.json()["artifacts"]
    assert Path(artifacts["reader_pdf"]).read_bytes().startswith(b"%PDF")
    assert Path(artifacts["imposed_pdf"]).read_bytes().startswith(b"%PDF")
    assert rendered.json()["export"]["reader_pages"] % 4 == 0
    assert client.post(f"/v1/zines/{zine_id}/render").json()["export"] == rendered.json()["export"]
    assert client.get(f"/v1/zines/{zine_id}/artifacts/reader").json()["path"] == artifacts["reader_pdf"]
    assert client.get(f"/v1/zines/{zine_id}/artifacts/not-a-kind").status_code == 422
    Path(artifacts["reader_pdf"]).write_bytes(b"unexpected changed PDF")
    assert client.get(f"/v1/zines/{zine_id}/artifacts/reader").status_code == 409
    assert client.get(f"/v1/poems/{poem['poem_id']}/revisions/1").json()["poem"]["transformed_text"] == poem["transformed_text"]


def test_dependency_save_http_partitions_old_chunk_settings_and_missing_preflight(tmp_path):
    client, engine, _ = client_fixture(tmp_path)
    _, source_review = import_and_review(client, tmp_path)
    library = client.app.state.library_store
    ids = [engine.index_sources(library, [source_review], size)["books"][0]["book_id"] for size in (0, 2)]
    failed = client.post("/v1/library/embeddings/save-dependencies", json={"name": "No partials", "book_ids": ids + ["book-" + "0" * 24]})
    assert failed.status_code == 404
    assert client.get("/v1/library/embeddings").json()["embeddings"] == []
    saved = client.post("/v1/library/embeddings/save-dependencies", json={"name": "Poem history", "book_ids": ids})
    assert saved.status_code == 201, saved.text
    assert len(saved.json()["embeddings"]) == 2
    assert client.post("/v1/library/embeddings/coverage", json={"book_ids": ids}).json()["unsaved_book_ids"] == []
