"""Package 5A: a variant whose swap run was merged into one step survives a project archive and resolves in a zine."""
from __future__ import annotations

from .test_compose import cycle
from .test_layout import fake_fit  # noqa: F401  (fixture)
from .test_project_archive import build_library, do_import, export, lib_b  # noqa: F401  (lib_b is a fixture)
from .zines.test_zines_v2 import put_pages


def test_a_merged_run_survives_export_import_and_resolves_in_a_zine(client, service, tmp_path, lib_b, fake_fit):  # noqa: F811
    built = build_library(client, service, tmp_path)
    group_id, child = built["group"]["id"], built["child"]
    cur = client.get(f"/v2/variants/{child['id']}").json()["variant"]
    rev, text = cur["revision"], cur["current_text"]
    # the child is a copy of its parent, so it starts with the parent's history and changed words
    first_rev, inherited = cur["revision"], cur["change_count"]
    start = text.index("gray")
    sp = (start, start + 4)
    for _ in range(4):                                   # one run of four clicks on one word
        r = cycle(client, child["id"], rev, sp, group_id)
        assert r.status_code == 200, r.text
        rev, text = r.json()["revision"], r.json()["variant"]["current_text"]
        word = r.json()["change"]["after"]
        sp = (sp[0], sp[0] + len(word))
    merged_text = text
    steps = [c for c in client.get(f"/v2/variants/{child['id']}/changes").json()["changes"]]
    new_steps = [c for c in steps if c["revision"] > first_rev]
    assert len(new_steps) == 1 and new_steps[0]["before"] == "gray"
    mine = client.get(f"/v2/variants/{child['id']}").json()["variant"]
    # a zine frame pinned to this revision shows the merged text
    zine = client.get(f"/v2/zines/{built['zine']['id']}").json()["zine"]
    comp = {"id": "run", "type": "composition", "box": {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.3}, "variant_id": child["id"],
            "revision": rev, "show_marks": False}
    assert put_pages(client, zine, [comp]).status_code == 200
    assert service.zines.resolver.variant(child["id"], rev, 1, 0).text == merged_text

    target = tmp_path / "out" / "runs.speculate"
    target.parent.mkdir()
    export(client, built["project"]["id"], target)
    svc_b, client_b = lib_b
    assert do_import(client_b, target)["status"] == "completed"

    theirs = client_b.get(f"/v2/variants/{child['id']}").json()["variant"]
    assert theirs["current_text"] == merged_text and theirs["change_count"] == mine["change_count"] == inherited + 1
    assert theirs["marks"] == mine["marks"] and theirs["revision"] == mine["revision"]
    assert client_b.get(f"/v2/variants/{child['id']}/changes").json()["changes"] == steps
    assert svc_b.zines.resolver.variant(child["id"], rev, 1, 0).text == merged_text
    # Undo still takes the word back to before the run, and Redo puts the run back
    undone = client_b.post(f"/v2/variants/{child['id']}/undo", json={"expected_revision": theirs["revision"]}).json()
    assert "gray" in undone["variant"]["current_text"] and undone["variant"]["change_count"] == inherited
    redone = client_b.post(f"/v2/variants/{child['id']}/redo").json()
    assert redone["variant"]["current_text"] == merged_text
