from pathlib import Path

from fastapi.testclient import TestClient

from wisp_slice.runtime import RuntimeContext
from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore

from ..helpers import make_epub, standard_sections
from .conftest import FakeV1Engine, import_sources, wait_job


def make_pdf(path: Path, pages: list[str]) -> Path:
    from reportlab.pdfgen import canvas
    c = canvas.Canvas(str(path))
    for page in pages:
        y = 780
        for line in page.split("\n"):
            c.drawString(72, y, line)
            y -= 18
        c.showPage()
    c.save()
    return path


def db_from(client, ids, chunking=None):
    r = client.post("/v2/databases", json={"title": "T", "model": "fake-embed", "chunking": chunking or {"mode": "paragraph"}, "source_ids": ids})
    assert r.status_code == 202, r.text
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    return r.json()["database"]["id"]


def test_pdf_pages_are_recorded_on_chunks(client, tmp_path):
    pdf = make_pdf(tmp_path / "doc.pdf", ["Page one has a red lighthouse.\nIt stands by the sea.", "Page two has a green garden.\nBees visit flowers.", "Page three is a quiet city by the sea tonight."])
    r = client.post("/v2/sources/import", json={"paths": [str(pdf)]})
    src = r.json()["sources"][0]
    assert src["format"] == "pdf" and not r.json()["errors"]
    db_id = db_from(client, [src["id"]])
    chunks = client.get(f"/v2/databases/{db_id}/chunks").json()["chunks"]
    pages = [(c["page_start"], c["page_end"]) for c in chunks]
    assert pages == [(1, 1), (2, 2), (3, 3)]
    text = client.get(f"/v2/sources/{src['id']}/text", params={"limit": 24000}).json()["text"]
    for c in chunks:
        assert text[c["char_start"]:c["char_end"]] == c["text"]
    hit = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "garden bees"}, "top_n": 1}).json()["results"][0]
    assert hit["page_start"] == 2 == hit["page_end"]
    t = client.post("/v2/texts", json={"path": str(pdf)}).json()["text"]       # text-bearing PDF imports as editable text, pages -> breaks
    assert len(t["page_breaks"]) == 2 and t["original_text"][t["page_breaks"][0]:].startswith("Page two")


def test_epub_chunks_have_null_pages_and_consistent_offsets(client, tmp_path):
    epub = make_epub(tmp_path / "story.epub", standard_sections(), title="Invented Orbit", author="Ada Example")
    src = client.post("/v2/sources/import", json={"paths": [str(epub)]}).json()["sources"][0]
    assert src["format"] == "epub" and src["title"] == "Invented Orbit" and src["authors"] == ["Ada Example"]
    db_id = db_from(client, [src["id"]])
    chunks = client.get(f"/v2/databases/{db_id}/chunks", params={"limit": 500}).json()["chunks"]
    assert chunks and all(c["page_start"] is None and c["page_end"] is None for c in chunks)
    text = client.get(f"/v2/sources/{src['id']}/text", params={"limit": 24000}).json()["text"]
    for c in chunks:
        assert text[c["char_start"]:c["char_end"]] == c["text"]
    assert client.get(f"/v2/chunks/{chunks[0]['id']}").json()["chunk"]["source_snapshot"]["authors"] == ["Ada Example"]
    t = client.post("/v2/texts", json={"path": str(epub)}).json()["text"]
    assert t["title"] == "Invented Orbit" and t["origin_path"] == str(epub)


def test_txt_form_feed_pages(client, tmp_path):
    p = tmp_path / "paged.txt"
    p.write_bytes(b"First page about the sea.\n\nStill page one.\n\n\f\nSecond page about fog.\n\n\f\nThird page about gardens.")
    src = client.post("/v2/sources/import", json={"paths": [str(p)]}).json()["sources"][0]
    db_id = db_from(client, [src["id"]])
    chunks = client.get(f"/v2/databases/{db_id}/chunks").json()["chunks"]
    by_text = {c["text"].split()[0]: c for c in chunks}
    assert (by_text["First"]["page_start"], by_text["Still"]["page_end"]) == (1, 1)
    assert by_text["Second"]["page_start"] == 2 and by_text["Third"]["page_end"] == 3


def test_v1_and_v2_coexist_and_old_root_untouched(client, tmp_path):
    assert client.get("/health").status_code == 200
    assert client.get("/v1/projects").status_code == 200
    paths = {r.path for r in client.app.routes}
    assert "/v1/projects" in paths and "/v2/databases" in paths and "/v2/compare" in paths
    old = tmp_path / "old-v1-root"
    assert not list(old.glob("speculate*")) and not (old / "vectors").exists()


def test_v2_sits_behind_the_runtime_guard(tmp_path, service):
    root = tmp_path / "wisp-root"
    store = CacheStore(root)
    context = RuntimeContext(build_id="test-build", port=43123)
    app = create_app(FakeV1Engine(store), cache_store=store, runtime=context)
    app.state.speculate = service
    with TestClient(app, base_url="http://127.0.0.1:43123") as c:
        assert c.get("/v2/sources").status_code == 401
        c.headers["Authorization"] = "Bearer " + context.token
        assert c.get("/v2/sources").status_code == 503                 # engine not ready yet
        r = c.post("/v1/bootstrap/initialize", json={**context.compatibility(), "client_request_id": "t"})
        assert r.status_code == 200, r.text
        assert c.get("/v2/sources").status_code == 200
        assert c.post("/v2/projects", json={"name": "p"}).status_code == 201
        assert c.post("/v2/projects", content=b"{}", headers={"content-type": "text/plain"}).status_code == 415
        assert c.get("/v2/sources", headers={"Authorization": "Bearer wrong"}).status_code == 401
