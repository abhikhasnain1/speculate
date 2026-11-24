"""Saved labels (3B): scoring from examples and counter-examples, percentiles, the few-example note, tag seeding, edit and
re-score, licence passages, project archives (ids remapped on import) and migration 10."""
from __future__ import annotations

import sqlite3

import numpy as np
import pytest

from wisp_slice.v2 import labels as labels_mod
from wisp_slice.v2.migrations import LATEST_VERSION, migrate

from .conftest import wait_job
from .test_project_archive import do_import, export, lib_b, make_client, rows  # noqa: F401  (lib_b is a fixture)


def passages(client, db_id):
    out = client.get(f"/v2/databases/{db_id}/chunks", params={"limit": 500}).json()["chunks"]
    return out


POOLS = {
    "sea": "sea wave harbour gull salt tide lighthouse shore boat foam storm anchor".split(),
    "city": "fog neon taxi tower street signal pavement engine rain window crowd lamp".split(),
    "garden": "leaf flower bee rose soil orchard petal gardener moss seed bloom stem".split(),
}


def book(theme: str) -> bytes:
    pool = POOLS[theme]
    return "\n\n".join(f"The {pool[i]} and the {pool[(i + 3) % 12]} met near the {pool[(i + 5) % 12]} while the {pool[(i + 7) % 12]} "
                        f"waited beside the {pool[(i + 9) % 12]}." for i in range(12)).encode("utf-8")


def of(chunks, sources, name):
    """The passage ids of one book, in reading order."""
    return [c["id"] for c in sorted(chunks, key=lambda c: c["global_seq"]) if c["source_id"] == sources[name]["id"]]


@pytest.fixture
def library(client, tmp_path):
    folder = tmp_path / "labelled"
    folder.mkdir()
    paths = {}
    for name in POOLS:
        paths[name] = folder / f"{name}.txt"
        paths[name].write_bytes(book(name))
    r = client.post("/v2/sources/import", json={"paths": [str(p) for p in paths.values()]})
    assert r.status_code == 201, r.text
    sources = {s["title"]: s for s in r.json()["sources"]}
    r = client.post("/v2/databases", json={"title": "Three", "model": "fake-embed", "chunking": {"mode": "paragraph"},
                                           "source_ids": [s["id"] for s in sources.values()]})
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    db_id = r.json()["database"]["id"]
    for name, tag in (("sea", "nautical"), ("city", "urban"), ("garden", "green")):
        client.patch(f"/v2/sources/{sources[name]['id']}", json={"tags": [tag], "metadata": {"mood": "wet" if name != "garden" else "dry"}})
    return db_id, sources, passages(client, db_id)


def make_label(client, db_id, **body):
    body.setdefault("name", "Sea")
    r = client.post(f"/v2/databases/{db_id}/labels", json=body)
    assert r.status_code == 201, r.text
    return r.json()["label"]


def scores(client, label_id, **params):
    r = client.get(f"/v2/labels/{label_id}/scores", params=params)
    assert r.status_code == 200, r.text
    return r.json()


# ----------------------------------------------------------------------------------------------- the maths
def test_direction_is_examples_minus_counter_examples_and_percentiles_rank():
    units = labels_mod.unit_rows(np.array([[1, 0, 0], [0.9, 0.1, 0], [0, 1, 0], [0, 0.9, 0.1], [0, 0, 1]], dtype=np.float32))
    d = labels_mod.direction_of(units, np.array([0, 1]), np.array([]))
    assert d is not None and np.linalg.norm(d) == pytest.approx(1.0)
    plain = units @ d
    assert plain[0] > plain[2] and plain[0] > plain[4]
    d2 = labels_mod.direction_of(units, np.array([0, 1]), np.array([2, 3]))
    # the counter-examples push the direction away from them
    assert float(units[2] @ d2) < float(units[2] @ d)
    p = labels_mod.percentiles(np.array([3.0, 1.0, 2.0, np.nan, 2.0]))
    assert p[1] == 0.0 and p[0] == 100.0 and p[2] == p[4] == pytest.approx(50.0) and np.isnan(p[3])
    # examples that cancel out, and no examples, have no direction
    same = labels_mod.unit_rows(np.array([[1, 0], [1, 0]], dtype=np.float32))
    assert labels_mod.direction_of(same, np.array([0]), np.array([1])) is None
    assert labels_mod.direction_of(same, np.array([], dtype=int), np.array([0])) is None


def test_confidence_says_when_examples_are_few():
    assert labels_mod.confidence(2, 0, None)["level"] == "few"
    assert any("rough" in n for n in labels_mod.confidence(2, 0, None)["notes"])
    assert any("not these" in n for n in labels_mod.confidence(8, 0, None)["notes"])
    assert not any("not these" in n for n in labels_mod.confidence(8, 3, None)["notes"])
    assert labels_mod.confidence(8, 3, None)["level"] == "some"
    assert labels_mod.confidence(30, 30, None)["level"] == "many"
    book = labels_mod.confidence(0, 0, {"label": "nautical", "value": "nautical"})
    assert book["level"] == "book" and "describes the book" in book["notes"][0]


def test_licence_and_front_matter_text_is_recognised():
    assert labels_mod.is_boilerplate("*** START OF THE PROJECT GUTENBERG EBOOK THE SEA ***")
    assert labels_mod.is_boilerplate("This eBook is for the use of anyone; see the Project Gutenberg License at gutenberg.org.")
    assert labels_mod.is_boilerplate("Copyright 1920. All rights reserved.")
    assert not labels_mod.is_boilerplate("The grey sea rolled under the pale harbour light.")


# ----------------------------------------------------------------------------------------------- the routes
def test_create_scores_every_passage_as_a_percentile(client, library):
    db_id, sources, chunks = library
    sea = of(chunks, sources, "sea")
    label = make_label(client, db_id, like=sea[:2], description="Water")
    assert label["like_count"] == 2 and label["unlike_count"] == 0 and label["seed"] is None and label["like"] == sea[:2]
    s = scores(client, label["id"])
    m = client.get(f"/v2/databases/{db_id}/map", params={"edges": "false"}).json()
    assert s["passage_count"] == len(m["points"]) == len(s["percentile"]) == len(chunks)
    pct = dict(zip([p["chunk_id"] for p in m["points"]], s["percentile"]))
    assert min(pct.values()) == 0 and max(pct.values()) == 100
    # the label's own examples are at the top; an unrelated garden passage is lower than the sea passages
    assert all(pct[c] >= 70 for c in sea[:2])
    garden = of(chunks, sources, "garden")
    assert garden and max(pct[c] for c in garden) < min(pct[c] for c in sea[:2])
    assert s["counts"]["like"] == 2 and s["counts"]["unlike"] == 0 and s["confidence"]["level"] == "few"
    assert len(s["top"]) == 10 and len(s["bottom"]) == 10 and s["top"][0]["percentile"] >= s["top"][-1]["percentile"]
    assert not {t["chunk_id"] for t in s["top"] + s["bottom"]} & set(sea[:2])      # ticked passages are not shown back
    assert all(0 <= t["percentile"] <= 100 and t["text"] and t["source_title"] for t in s["top"])
    assert s["model"] == "fake-embed"


def test_counter_examples_widen_the_gap(client, library):
    db_id, sources, chunks = library
    sea, city = of(chunks, sources, "sea"), of(chunks, sources, "city")
    plain = make_label(client, db_id, name="Plain", like=sea[:2])
    contrast = make_label(client, db_id, name="Contrast", like=sea[:2], unlike=city[:2])
    a, b = scores(client, plain["id"]), scores(client, contrast["id"])
    m = client.get(f"/v2/databases/{db_id}/map", params={"edges": "false"}).json()
    order = [p["chunk_id"] for p in m["points"]]
    pa, pb = dict(zip(order, a["percentile"])), dict(zip(order, b["percentile"]))
    held_out_sea = sea[2:]
    gap = lambda p: np.mean([p[c] for c in held_out_sea]) - np.mean([p[c] for c in city])   # noqa: E731
    assert gap(pb) >= gap(pa) and b["counts"]["unlike"] == 2
    assert "not these" in " ".join(a["confidence"]["notes"]) and "not these" not in " ".join(b["confidence"]["notes"])
    # a passage cannot be a counter-example of the label it is an example of: the later choice wins
    both = client.post(f"/v2/databases/{db_id}/labels", json={"name": "Both", "like": sea[:2], "unlike": [sea[0], city[0]]}).json()["label"]
    assert both["like"] == sea[:2] and both["unlike"] == [city[0]]


def test_seed_from_a_book_tag_or_field(client, library):
    db_id, sources, chunks = library
    label = make_label(client, db_id, name="Nautical", seed={"field": "tags", "value": "nautical"})
    assert label["seed"]["value"] == "nautical" and label["seed"]["like_source_count"] == 1 and label["seed"]["unlike_source_count"] == 2
    assert label["like_count"] == 0                                  # nothing ticked by hand
    s = scores(client, label["id"])
    sea_n = len(of(chunks, sources, "sea"))
    assert s["counts"]["seed_like_passages"] == sea_n and s["counts"]["seed_unlike_passages"] == len(chunks) - sea_n
    assert s["confidence"]["level"] == "book" and "describes the book" in s["confidence"]["notes"][0]
    m = client.get(f"/v2/databases/{db_id}/map", params={"edges": "false"}).json()
    by_source = {p["chunk_id"]: p["source_id"] for p in m["points"]}
    mean = lambda sid: np.mean([v for c, v in zip(by_source, s["percentile"]) if by_source[c] == sid])   # noqa: E731
    assert mean(sources["sea"]["id"]) > mean(sources["garden"]["id"])
    # a metadata field works the same; without counter-books only the tagged books count
    wet = make_label(client, db_id, name="Wet", seed={"field": "meta:mood", "value": "wet", "others_as_counter": False})
    assert wet["seed"]["like_source_count"] == 2 and wet["seed"]["unlike_source_count"] == 0
    assert scores(client, wet["id"])["counts"]["seed_unlike_passages"] == 0
    # values that do not exist, and a label with nothing to learn from, are refused
    bad = client.post(f"/v2/databases/{db_id}/labels", json={"name": "X", "seed": {"field": "tags", "value": "nope"}})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "invalid_seed"
    none = client.post(f"/v2/databases/{db_id}/labels", json={"name": "Y"})
    assert none.status_code == 422 and none.json()["error"]["code"] == "no_examples"


def test_filter_threshold_is_a_percentile_cut(client, library):
    db_id, sources, chunks = library
    sea = of(chunks, sources, "sea")
    s = scores(client, make_label(client, db_id, like=sea[:2])["id"])
    kept = [p for p in s["percentile"] if p is not None and p >= 80]
    assert 1 <= len(kept) <= len(chunks) * 0.35            # "the top fifth": about a fifth of the passages pass


def test_edit_and_rescore(client, library):
    db_id, sources, chunks = library
    sea, city = of(chunks, sources, "sea"), of(chunks, sources, "city")
    label = make_label(client, db_id, like=sea[:1])
    before = scores(client, label["id"])
    r = client.patch(f"/v2/labels/{label['id']}", json={"like": sea[:3], "unlike": city[:2], "name": "Sea, wider", "description": "d"})
    assert r.status_code == 200, r.text
    edited = r.json()["label"]
    assert edited["name"] == "Sea, wider" and edited["like_count"] == 3 and edited["unlike_count"] == 2 and edited["updated_at"] >= label["updated_at"]
    after = scores(client, label["id"])
    assert after["percentile"] != before["percentile"] and after["counts"]["like"] == 3 and after["confidence"]["level"] == "few"
    assert client.get(f"/v2/labels/{label['id']}").json()["label"]["like"] == sea[:3]
    assert [x["name"] for x in client.get(f"/v2/databases/{db_id}/labels").json()["labels"]] == ["Sea, wider"]
    # a name is unique within a database, ignoring case; every example cannot be removed
    make_label(client, db_id, name="Other", like=city[:1])
    clash = client.patch(f"/v2/labels/{label['id']}", json={"name": "other"})
    assert clash.status_code == 409 and clash.json()["error"]["code"] == "label_name_taken"
    assert client.patch(f"/v2/labels/{label['id']}", json={"like": []}).json()["error"]["code"] == "no_examples"
    # moving a passage from one side to the other
    moved = client.patch(f"/v2/labels/{label['id']}", json={"unlike": [sea[0]]}).json()["label"]
    assert sea[0] in moved["unlike"] and sea[0] not in moved["like"]
    # unknown passages are refused; a missing label is a 404; delete removes it
    assert client.patch(f"/v2/labels/{label['id']}", json={"like": ["chk_nope"]}).json()["error"]["code"] == "unknown_passage"
    assert client.get("/v2/labels/lbl_nope").status_code == 404 and client.get("/v2/labels/lbl_nope/scores").status_code == 404
    assert client.delete(f"/v2/labels/{label['id']}").json()["deleted"] is True
    assert client.get(f"/v2/labels/{label['id']}").status_code == 404


def test_passages_that_left_the_database_are_counted_not_fatal(client, library, service):
    db_id, sources, chunks = library
    sea = of(chunks, sources, "sea")
    label = make_label(client, db_id, like=sea[:3])
    gone = sea[2]
    service.db.run("DELETE FROM chunk WHERE id=?", (gone,))
    s = scores(client, label["id"])
    assert s["counts"]["gone"] == 1 and s["counts"]["like"] == 2


def test_licence_passages_are_not_examples_or_scored(client, library, service):
    db_id, sources, chunks = library
    sea = of(chunks, sources, "sea")
    service.db.run("UPDATE chunk SET text=? WHERE id=?", ("*** START OF THE PROJECT GUTENBERG EBOOK ***", sea[0]))
    label = make_label(client, db_id, like=[sea[0], sea[1]])
    s = scores(client, label["id"])
    assert s["counts"]["licence"] == 1 and s["counts"]["like"] == 1
    m = client.get(f"/v2/databases/{db_id}/map", params={"edges": "false"}).json()
    pct = dict(zip([p["chunk_id"] for p in m["points"]], s["percentile"]))
    assert pct[sea[0]] is None and s["scored_count"] == len(chunks) - 1
    assert sea[0] not in {t["chunk_id"] for t in s["top"] + s["bottom"]}


def test_the_seam_gives_the_direction_and_the_example_passages(client, library, service):
    db_id, sources, chunks = library
    sea, city = of(chunks, sources, "sea"), of(chunks, sources, "city")
    label = make_label(client, db_id, like=sea[:2], unlike=city[:1])
    labels = labels_mod.labels_of(service)
    d = labels.direction(label["id"])
    assert d.dtype == np.float32 and d.shape == (service.embedding.index(db_id).matrix.shape[1],)
    assert float(np.linalg.norm(d)) == pytest.approx(1.0, abs=1e-5)
    assert labels.example_ids(label["id"]) == {"like": sea[:2], "unlike": city[:1]}
    seeded = make_label(client, db_id, name="Seeded", seed={"field": "tags", "value": "urban"})
    assert len(labels.example_ids(seeded["id"])["like"]) == len(of(chunks, sources, "city"))


def test_a_trashed_or_unknown_database_has_no_labels(client, library):
    db_id, _, chunks = library
    assert client.get("/v2/databases/edb_nope/labels").status_code == 404
    assert client.post("/v2/databases/edb_nope/labels", json={"name": "x", "like": [chunks[0]["id"]]}).status_code == 404


def test_purging_a_database_removes_its_labels(client, library, service):
    db_id, _, chunks = library
    make_label(client, db_id, like=[chunks[0]["id"]])
    assert rows(service, "SELECT id FROM saved_label")
    assert client.delete(f"/v2/databases/{db_id}").status_code == 200
    assert client.delete(f"/v2/trash/db/{db_id}").status_code in (200, 204)
    assert rows(service, "SELECT id FROM saved_label") == []


# ----------------------------------------------------------------------------------------------- migration 11
def test_migration_11_adds_the_label_table_and_keeps_data(tmp_path):
    assert LATEST_VERSION >= 11
    conn = sqlite3.connect(tmp_path / "m.sqlite", isolation_level=None)
    conn.row_factory = sqlite3.Row
    assert migrate(conn, upto=10) == 10
    with pytest.raises(sqlite3.OperationalError):
        conn.execute("SELECT * FROM saved_label")
    assert migrate(conn) == LATEST_VERSION
    assert conn.execute("SELECT COUNT(*) FROM saved_label").fetchone()[0] == 0
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(saved_label)")}
    assert {"id", "db_id", "name", "description", "like_ids", "unlike_ids", "seed", "created_at", "updated_at"} <= cols
    assert migrate(conn) == LATEST_VERSION                     # idempotent


# ----------------------------------------------------------------------------------------------- project archives
def project_with(client, db_id):
    pr = client.post("/v2/projects", json={"name": "Labelled"}).json()["project"]
    assert client.post(f"/v2/projects/{pr['id']}/items", json={"item_kind": "db", "item_id": db_id}).status_code in (200, 201)
    return pr


def test_archive_round_trip_carries_labels(client, library, service, lib_b, tmp_path):
    db_id, sources, chunks = library
    sea, city = of(chunks, sources, "sea"), of(chunks, sources, "city")
    hand = make_label(client, db_id, name="By hand", like=sea[:2], unlike=city[:1], description="ticked")
    seeded = make_label(client, db_id, name="By tag", seed={"field": "tags", "value": "nautical"})
    target = tmp_path / "out.speculate"
    result = export(client, project_with(client, db_id)["id"], target)
    assert result["counts"]["labels"] == 2
    import json
    import zipfile
    with zipfile.ZipFile(target) as zf:
        manifest = json.loads(zf.read("manifest.json"))
        assert {x["name"] for x in manifest["contents"]["labels"]} == {"By hand", "By tag"}
        rec = json.loads(zf.read(next(x["file"] for x in manifest["contents"]["labels"] if x["name"] == "By hand")))
        assert rec["like"] == sea[:2] and rec["unlike"] == city[:1]
    svc_b, client_b = lib_b
    assert client_b.post("/v2/project-archives/inspect", json={"path": str(target)}).json()["counts"]["label"]["add"] == 2
    job = do_import(client_b, target)
    assert job["status"] == "completed" and job["result"]["created"]["labels"] == 2, job
    got = {x["name"]: x for x in client_b.get(f"/v2/databases/{db_id}/labels").json()["labels"]}
    assert set(got) == {"By hand", "By tag"} and got["By hand"]["description"] == "ticked"
    mine = client_b.get(f"/v2/labels/{hand['id']}").json()["label"]
    assert mine["like"] == sea[:2] and mine["unlike"] == city[:1]
    # the imported label scores exactly as it did where it was made
    assert scores(client_b, hand["id"])["percentile"] == scores(client, hand["id"])["percentile"]
    assert scores(client_b, seeded["id"])["counts"]["seed_like_passages"] == scores(client, seeded["id"])["counts"]["seed_like_passages"]
    # the same archive again adds nothing; the same label arriving in a library that has it is reused
    again = do_import(client, target)
    assert again["status"] == "completed" and again["result"]["reused"]["labels"] == 2 and again["result"]["created"]["labels"] == 0
    assert len(client.get(f"/v2/databases/{db_id}/labels").json()["labels"]) == 2


def test_archive_import_remaps_example_passage_ids(client, library, service, tmp_path):
    db_id, sources, chunks = library
    sea, city = of(chunks, sources, "sea"), of(chunks, sources, "city")
    label = make_label(client, db_id, name="Remapped", like=sea[:2], unlike=city[:1])
    target = tmp_path / "remap.speculate"
    export(client, project_with(client, db_id)["id"], target)
    # the passages of this database change here (one is gone), so the archive's database is brought in as a copy with
    # fresh passage ids; the label must follow its passages to the copy
    service.db.run("DELETE FROM chunk WHERE id=?", (chunks[-1]["id"],))
    job = do_import(client, target)
    assert job["status"] == "completed", job
    copy_db = next(r["id"] for r in rows(service, "SELECT id FROM embedding_db") if r["id"] != db_id)
    copies = client.get(f"/v2/databases/{copy_db}/labels").json()["labels"]
    assert [x["name"] for x in copies] == ["Remapped"] and copies[0]["id"] != label["id"]
    detail = client.get(f"/v2/labels/{copies[0]['id']}").json()["label"]
    text_of = lambda cid: client.get(f"/v2/chunks/{cid}").json()["chunk"]["text"]   # noqa: E731
    assert set(detail["like"]).isdisjoint(sea) and [text_of(c) for c in detail["like"]] == [text_of(c) for c in sea[:2]]
    assert [text_of(c) for c in detail["unlike"]] == [text_of(city[0])]
    assert all(client.get(f"/v2/chunks/{c}").json()["chunk"]["db_id"] == copy_db for c in detail["like"] + detail["unlike"])
    assert scores(client, detail["id"])["counts"]["like"] == 2
    # the original is untouched
    assert client.get(f"/v2/labels/{label['id']}").json()["label"]["like"] == sea[:2]


def test_archive_label_names_stay_unique_in_a_database(client, library, service, tmp_path):
    db_id, sources, chunks = library
    sea = of(chunks, sources, "sea")
    label = make_label(client, db_id, name="Same name", like=sea[:2])
    target = tmp_path / "names.speculate"
    export(client, project_with(client, db_id)["id"], target)
    client.patch(f"/v2/labels/{label['id']}", json={"like": sea[:3]})        # different content now, same id and name
    job = do_import(client, target)
    assert job["status"] == "completed", job
    names = sorted(x["name"] for x in client.get(f"/v2/databases/{db_id}/labels").json()["labels"])
    assert names == ["Same name", "Same name (2)"]
