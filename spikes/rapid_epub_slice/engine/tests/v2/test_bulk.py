"""1C: bulk trash, restore and add-to-project are one request with a result per item."""
import pytest


@pytest.fixture
def many(client, tmp_path):
    ids = []
    for i in range(90):   # more than the engine's 32 concurrent requests
        path = tmp_path / f"book{i}.txt"
        path.write_text(f"Book {i}\n\nA line of words number {i}.\n", encoding="utf-8")
        ids.append(client.post("/v2/sources/import", json={"paths": [str(path)]}).json()["sources"][0]["id"])
    return ids


def test_trash_and_restore_90_in_one_request(client, many):
    items = [{"kind": "source", "id": s} for s in many]
    r = client.post("/v2/trash/bulk", json={"action": "delete", "items": items})
    assert r.status_code == 200
    body = r.json()
    assert (body["done"], body["failed"], body["already"]) == (90, 0, 0)
    assert len(client.get("/v2/trash").json()["items"]) == 90
    assert client.get("/v2/sources").json()["sources"] == []
    # Repeating counts items that are already in the Trash as done, not failed.
    again = client.post("/v2/trash/bulk", json={"action": "delete", "items": items}).json()
    assert (again["done"], again["failed"], again["already"]) == (90, 0, 90)
    back = client.post("/v2/trash/bulk", json={"action": "restore", "items": items}).json()
    assert (back["done"], back["failed"]) == (90, 0)
    assert len(client.get("/v2/sources").json()["sources"]) == 90
    assert client.get("/v2/trash").json()["items"] == []


def test_a_bad_item_fails_alone(client, many):
    items = [{"kind": "source", "id": many[0]}, {"kind": "source", "id": "src_missing"}, {"kind": "bogus", "id": "x"},
             {"kind": "source", "id": many[1]}]
    body = client.post("/v2/trash/bulk", json={"action": "delete", "items": items}).json()
    assert (body["done"], body["failed"]) == (2, 2)
    assert [r["ok"] for r in body["results"]] == [True, False, False, True]
    assert body["results"][1]["error"]["code"] == "source_not_found"
    assert body["results"][2]["error"]["code"] == "invalid_trash_kind"
    assert len(client.get("/v2/trash").json()["items"]) == 2


def test_restore_blocked_by_a_path_clash_fails_that_item_only(client, many):
    s0 = many[0]
    path = client.get(f"/v2/sources/{s0}").json()["source"]["path"]
    client.delete(f"/v2/sources/{s0}")
    client.post("/v2/sources/import", json={"paths": [path]})          # a new source takes the path
    client.delete(f"/v2/sources/{many[1]}")
    body = client.post("/v2/trash/bulk", json={"action": "restore", "items": [
        {"kind": "source", "id": s0}, {"kind": "source", "id": many[1]}]}).json()
    assert [r["ok"] for r in body["results"]] == [False, True]
    assert body["results"][0]["error"]["code"] == "source_path_in_use"


def test_bulk_requests_are_validated(client):
    assert client.post("/v2/trash/bulk", json={"action": "purge", "items": []}).status_code == 422
    assert client.post("/v2/trash/bulk", json={"action": "delete"}).status_code == 422
    assert client.post("/v2/trash/bulk", json={"action": "delete", "items": [1]}).status_code == 422


def test_add_90_to_a_project_and_repeat(client, many):
    pid = client.post("/v2/projects", json={"name": "Big"}).json()["project"]["id"]
    items = [{"item_kind": "source", "item_id": s} for s in many]
    first = client.post(f"/v2/projects/{pid}/items/bulk", json={"items": items[:40]}).json()
    assert (first["done"], first["already"], first["failed"]) == (40, 0, 0)
    second = client.post(f"/v2/projects/{pid}/items/bulk", json={"items": items}).json()
    assert (second["done"], second["already"], second["failed"]) == (90, 40, 0)     # already there is success
    assert len(client.get(f"/v2/projects/{pid}").json()["project"]["items"]) == 90


def test_add_to_project_reports_each_failure(client, many):
    pid = client.post("/v2/projects", json={"name": "P"}).json()["project"]["id"]
    client.delete(f"/v2/sources/{many[2]}")
    body = client.post(f"/v2/projects/{pid}/items/bulk", json={"items": [
        {"item_kind": "source", "item_id": many[0]}, {"item_kind": "source", "item_id": many[2]},
        {"item_kind": "nope", "item_id": "x"}]}).json()
    assert (body["done"], body["failed"]) == (1, 2)
    assert body["results"][1]["error"]["code"] == "source_not_found"
    assert body["results"][2]["error"]["code"] == "invalid_request"
    assert client.post("/v2/projects/prj_missing/items/bulk", json={"items": []}).status_code == 404


def test_models_asks_ollama_once_when_it_is_down(client, service, embedder):
    """F24: with Ollama off every model fails the same way, so the second is not probed (each probe waits on Windows)."""
    from wisp_slice.errors import WispError

    class Second(type(embedder)):
        model_name = "fake-second"
        probed = 0

        def model_identity(self):
            Second.probed += 1
            return "x"

    def boom():
        raise WispError("ollama_unavailable", "Ollama is not reachable on the local loopback service.", status_code=503)
    embedder.model_identity = boom
    service.embedding.embedders["fake-second"] = Second()
    body = client.get("/v2/models").json()
    assert [m["available"] for m in body["models"]] == [False, False]
    assert {m["error"]["code"] for m in body["models"]} == {"ollama_unavailable"}
    assert Second.probed == 0
