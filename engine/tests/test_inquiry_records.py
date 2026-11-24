"""Invented-source inquiry preservation, provenance and transaction contracts."""
from copy import deepcopy
import hashlib
import json
import re
import sqlite3
import threading
import zipfile

import pytest
from fastapi.testclient import TestClient

from wisp_slice.candidate_store import CandidateStore
from wisp_slice.data_operations import DataOperationGate
from wisp_slice.errors import WispError
from wisp_slice.inquiry_store import InquiryStore
from wisp_slice.inquiry_workflows import InquiryWorkflows
from wisp_slice.inquiry_analysis import InquiryAnalysis
from wisp_slice.experiments import digest
from wisp_slice.pos import SpacyCandidateExtractor
from wisp_slice.project_workflows import ProjectWorkflows
from wisp_slice.retrieval_history import RetrievalHistory
from wisp_slice.service import create_app
from wisp_slice.transformation_history import TransformationHistory
from wisp_slice.workspace import WorkspaceStore
from wisp_slice.workspace_backup import WorkspaceBackup

from .test_analysis import build, cache_book
from .test_candidate_workflows import model, event
from .test_engine import FakeToken
from .test_exploration_service import wait_job


class ObservedNlp:
    meta = {"version": "invented-1"}

    def pipe(self, texts, batch_size=16):
        for text in texts:
            yield [FakeToken(match.group(), match.group().casefold(), "NOUN", idx=match.start(), morph="Number=Sing")
                   for match in re.finditer(r"\w+", text)]


def setup(tmp_path, *, texts=None):
    analysis, cache = build(tmp_path)
    book = cache_book(cache, texts=texts)
    saved = analysis.prepare_map({"book_ids": [book]})
    analysis.engine.pos_extractor = SpacyCandidateExtractor(nlp=ObservedNlp())
    workspace = WorkspaceStore(cache.root)
    project = workspace.create_project("Invented inquiry")["project_id"]
    history = RetrievalHistory(cache.root)
    transformations = TransformationHistory(cache.root, history, workspace)
    state = InquiryStore(workspace, analysis, CandidateStore(cache.root), transformations)
    workflows = InquiryWorkflows(state, history, analysis.engine)
    refs = [{"experiment_id": saved["experiment_id"], "passage_id": item["passage_id"]}
            for item in analysis.map_points(saved["experiment_id"])["points"]]
    return state, workflows, project, refs, cache


def request(rev=0, key="change", **fields):
    return {"expected_revision": rev, "idempotency_key": key, **fields}


def prepare(state, workflows, project, refs, *, revision=0, key="prepare"):
    payload = {"name": "Deliberate vocabulary", "passages": refs, "expected_revision": revision, "request_id": key}
    frozen = state.freeze_job(project, "wordbank", payload, workflows.preparation_request)
    return workflows.prepare(frozen)["preview"]


def test_notes_exact_unicode_pair_revisions_removal_and_offline_recovery(tmp_path):
    text = "জল 🌙 cafe\u0301 remembers."
    state, workflows, project, refs, cache = setup(tmp_path, texts=[text, "A second invented passage.", "Unselected secret source text."])
    paired = state.change(project, "pair", request(passages=refs[:2]))
    assert paired["pair"][0]["passage"]["text"] == text
    start = text.index("🌙")
    payload = request(1, "note", text="The moon links these passages.", assessment="uncertain", passages=refs[:2],
                      quotes=[{"passage_index": 0, "start": start, "end": start + 1, "text": "🌙"}])
    noted = state.change(project, "note", payload)
    assert state.change(project, "note", payload) == noted
    note_id = noted["notes"][0]["note_id"]
    edited = state.change(project, "note", request(2, "edit", text="A revised human reading.", passages=refs[:2], note_id=note_id))
    assert state.get(project, 2)["notes"][0]["text"] == payload["text"]
    assert edited["notes"][0]["note_id"] == note_id
    # The copied exact evidence remains usable without caches, vectors or model.
    state.analysis.passage = lambda *_: (_ for _ in ()).throw(AssertionError("No authority lookup needed"))
    state.analysis.experiments.get = lambda *_: (_ for _ in ()).throw(AssertionError("No authority lookup needed"))
    assert state.passages(refs[:1], retained=noted)[0]["text_sha256"] == hashlib.sha256(text.encode()).hexdigest()
    removed = state.change(project, "remove_note", request(3, "remove"), note_id)
    assert not removed["notes"]
    assert state.get(project, 2)["notes"][0]["quotes"][0]["text"] == "🌙"
    report = workflows.report(removed)
    assert "earlier revision retained" in report["markdown"]
    with state.workspace._write_connection() as connection:
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute("DELETE FROM inquiry_revisions WHERE project_id=?", (project,))


@pytest.mark.parametrize("quote", [
    {"passage_index": 0, "start": 4, "end": 6, "text": "🌙"},
    {"passage_index": False, "start": 0, "end": 1, "text": "জ"},
    {"passage_index": 4, "start": 0, "end": 1, "text": "জ"},
    {"passage_index": 0, "start": -1, "end": 1, "text": "জ"}])
def test_rejects_inexact_unicode_and_invalid_note_without_revision(tmp_path, quote):
    state, _, project, refs, _ = setup(tmp_path, texts=["জল 🌙 cafe\u0301 remembers.", "Second.", "Third."])
    with pytest.raises(WispError):
        state.change(project, "note", request(text="Observation", passages=refs[:1], quotes=[quote]))
    assert state.get(project)["revision"] == 0


def test_passage_wordbank_observed_pos_and_mixed_true_search_browse_provenance(tmp_path):
    state, workflows, project, refs, _ = setup(tmp_path)
    preview = state.analysis.preview_query(refs[0]["experiment_id"], {"text": "red", "top_k": 1})
    query = state.analysis.save_preview(refs[0]["experiment_id"], preview["preview_id"])
    refs[0]["query_experiment_id"] = query["experiment_id"]
    prepared = prepare(state, workflows, project, refs[:2])
    bank = prepared["wordbank"]
    observed = {candidate["text"] for candidate in bank["candidates_by_pos"]["NOUN"]}
    assert {"house", "bird"} <= observed
    assert "signal" not in observed
    for candidate in bank["candidates_by_pos"]["NOUN"]:
        assert candidate["morph"]["Number"] == "Sing"
        for source in candidate["provenance"]:
            p = prepared["passages"][0 if source["origin"] == "query" else 1]["passage"]
            assert source["book_title"] == p["title"]
            assert source["section_label"] == p["section_label"]
            assert source["source"] == p.get("source", {})
            assert p["text"][source["chunk_char_start"]:source["chunk_char_end"]] == candidate["text"]
            assert "score" not in source and "rank" not in source
            if source["origin"] == "query":
                assert source["query_score"] == pytest.approx(1)
                assert source["query_rank"] == 1
            else:
                assert "query_score" not in source and "query_rank" not in source
    assert not state.get(project)["adoptions"]
    adopted = state.change(project, "adopt", request(preview_id=prepared["preview_id"]))
    assert adopted["active_adoption_id"] == adopted["adoptions"][0]["adoption_id"]
    # Real existing transformation validation accepts the new evidence authority.
    candidate = next(c for c in bank["candidates_by_pos"]["NOUN"] if c["text"] == "house")
    saved = state.transformations.record(event(model(), model("house", candidate)))
    trail = workflows.retrievals.trail([model("house", candidate)["segments"][0]])["rows"][0]
    assert trail["history_status"] == "available"
    assert trail["retrievals"][0]["retrieval_mode"] == "passage_selection"
    assert trail["retrievals"][0]["selection"]["passages"][0]["origin"]["query"]["text"] == "red"
    capture = state.change(project, "capture", request(1, "capture", name="Version one", text="house", transformation_event_ids=[saved["event_id"]]))
    assert capture["captures"][0]["transformations"][0]["after"]["segments"][0]["candidate"] == candidate
    assert "moon → house" in workflows.report(capture)["markdown"]


def test_query_origin_must_have_actually_highlighted_passage(tmp_path):
    state, workflows, project, refs, _ = setup(tmp_path)
    preview = state.analysis.preview_query(refs[0]["experiment_id"], {"text": "red", "top_k": 1})
    query = state.analysis.save_preview(refs[0]["experiment_id"], preview["preview_id"])
    refs[1]["query_experiment_id"] = query["experiment_id"]
    with pytest.raises(WispError) as exc:
        prepare(state, workflows, project, refs[1:2])
    assert exc.value.code == "inquiry_query_mismatch"
    assert not state.get(project)["adoptions"]


def test_stale_and_foreign_adoption_rejected_but_exact_receipt_replays(tmp_path):
    state, workflows, project, refs, _ = setup(tmp_path)
    first = prepare(state, workflows, project, refs[:1])
    second = prepare(state, workflows, project, refs[1:2], key="prepare-two")
    other = state.workspace.create_project("Other")["project_id"]
    with pytest.raises(WispError) as exc:
        state.change(other, "adopt", request(preview_id=first["preview_id"]))
    assert exc.value.code == "inquiry_adoption_stale"
    one = state.change(project, "adopt", request(preview_id=first["preview_id"]))
    with pytest.raises(WispError):
        state.change(project, "adopt", request(1, "stale-preview", preview_id=second["preview_id"]))
    assert state.change(project, "adopt", request(preview_id=first["preview_id"])) == one
    assert state.get(project)["revision"] == 1
    with pytest.raises(WispError):
        state.change(project, "pair", request(passages=[]))


def test_atomic_competing_notes_preserve_only_one_next_revision(tmp_path):
    state, _, project, refs, _ = setup(tmp_path)
    barrier = threading.Barrier(2)
    results = []
    def write(key):
        barrier.wait()
        try:
            results.append(state.change(project, "note", request(key=key, text=key, passages=refs[:1])))
        except WispError as exc:
            results.append(exc.code)
    threads = [threading.Thread(target=write, args=(key,)) for key in ("first", "second")]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=10)
        assert not thread.is_alive()
    assert len([r for r in results if isinstance(r, dict)]) == 1
    assert "revision_conflict" in results
    assert state.get(project)["revision"] == 1


def test_selected_export_snapshot_rights_checksum_and_project_copy_backup(tmp_path):
    state, workflows, project, refs, cache = setup(tmp_path)
    original = state.change(project, "note", request(text="My reading", passages=refs[:1]))
    frozen = state.freeze_job(project, "export", {"expected_revision": 1, "request_id": "export", "include_source_text": False}, workflows.export_request)
    state.change(project, "remove_note", request(1, "remove"), original["notes"][0]["note_id"])
    exported = workflows.export(frozen)["export"]
    assert exported["revision"] == 1
    assert workflows.export(frozen)["export"] == exported
    with zipfile.ZipFile(workflows.export_artifact(exported["export_id"])) as bundle:
        inquiry = json.loads(bundle.read("inquiry.json"))
        assert "text" not in inquiry["notes"][0]["passages"][0]["passage"]
        joined = b"".join(bundle.read(n) for n in bundle.namelist())
        assert b"Quiet stars returned." not in joined
        assert b"The red house remembers." not in joined
        assert b"My reading" in joined
    full = workflows.export({**frozen, "include_source_text": True})["export"]
    with zipfile.ZipFile(workflows.export_artifact(full["export_id"])) as bundle:
        assert b"The red house remembers." in bundle.read("report.md")
        assert b"Quiet stars returned." not in bundle.read("report.md")
    copied = ProjectWorkflows(state.workspace).action(project, "duplicate", {"name": "Copy", "expected_revision": 1, "idempotency_key": "clone"})
    clone = state.get(copied["project_id"], 1)
    assert clone["notes"] == original["notes"]
    assert state.get(project, 1) == original
    backups = WorkspaceBackup(cache.root, DataOperationGate())
    backup = backups.create(backup_id="backup-" + "a" * 32, name="Inquiry backup", include_sources=False, include_vectors=False)
    destination = tmp_path / "restored"
    backups.restore(backup["archive_path"], destination=str(destination), expected_manifest_sha256=backup["manifest_sha256"])
    restored = InquiryStore(WorkspaceStore(destination), state.analysis, state.candidates, state.transformations)
    assert restored.get(project, 1) == original
    assert restored.get(copied["project_id"], 1)["notes"] == original["notes"]
    with workflows.export_artifact(full["export_id"]).open("ab") as output:
        output.write(b"tamper")
    with pytest.raises(WispError, match="checksum"):
        workflows.export_artifact(full["export_id"])


def test_api_jobs_cancel_safe_project_revision_replay_and_report_download(tmp_path):
    state, workflows, project, refs, cache = setup(tmp_path)
    app = create_app(state.analysis.engine, cache_store=cache)
    with TestClient(app) as client:
        route = f"/v1/projects/{project}/inquiry"
        assert client.get(route).json()["inquiry"]["revision"] == 0
        body = {"name": "API vocabulary", "passages": refs[:1], "expected_revision": 0, "request_id": "api-prepare"}
        response = client.post(route + "/wordbank/jobs", json=body)
        prepared = wait_job(client, response)["preview"]
        adoption = request(preview_id=prepared["preview_id"])
        adopted = client.post(route + "/adoptions", json=adoption)
        assert adopted.status_code == 200, adopted.text
        assert adopted.json()["wordbank"]["candidates_by_pos"]
        assert client.post(route + "/wordbank/jobs", json=body).json()["job_id"] == response.json()["job_id"]
        assert client.post(route + "/wordbank/jobs", json={**body, "name": "Different"}).status_code == 409
        export = wait_job(client, client.post(route + "/export/jobs", json={"expected_revision": 1, "request_id": "api-export", "include_source_text": False}))["export"]
        assert client.get("/v1/inquiry/exports/" + export["export_id"] + "/artifact").content[:2] == b"PK"
        assert client.get(route + "/report").json()["report"]["revision"] == 1
        assert client.get(route + "/revisions/0").json()["inquiry"]["revision"] == 0


def test_cancellation_does_not_publish_vocabulary_or_adoption(tmp_path):
    state, workflows, project, refs, _ = setup(tmp_path)
    frozen = workflows.preparation_request(project, {"name": "Canceled", "passages": refs[:1], "expected_revision": 0, "request_id": "cancel"})
    def canceled():
        raise WispError("canceled", "Canceled")
    with pytest.raises(WispError, match="Canceled"):
        workflows.prepare(frozen, canceled)
    assert state.candidates.list("wordbank") == []
    assert state.get(project)["revision"] == 0


def test_capture_links_advanced_records_without_rescoring_or_leaking_source_excerpts(tmp_path):
    state, workflows, project, refs, _ = setup(tmp_path)
    state.advanced = InquiryAnalysis(state.analysis)
    eid = refs[0]["experiment_id"]
    before = state.advanced.create_probe(eid, {"text": "red", "version_label": "Before", "top_k": 1})
    after = state.advanced.create_probe(eid, {"text": "blue", "version_label": "After", "top_k": 1})
    comparison = state.advanced.compare(eid, {"before_probe_id": before["probe_id"], "after_probe_id": after["probe_id"]})
    original = deepcopy(state.advanced.export_records(comparison_ids=[comparison["comparison_id"]]))
    captured = state.change(project, "capture", request(name="Comparison captured", text="blue", probe_ids=[after["probe_id"]], comparison_ids=[comparison["comparison_id"]]))
    state.analysis.engine.embedder.embed_query = lambda *_: (_ for _ in ()).throw(AssertionError("Report must remain offline"))
    report = workflows.report(captured)
    assert "Before: Before (selected text)" in report["markdown"]
    assert "Associations retained: 0; gained: 1; lost: 1" in report["markdown"]
    assert "Invented book source-one" in report["markdown"]
    assert "preview" not in json.dumps(report["inquiry"]["captures"][0]["research"])
    exported = workflows.export({"inquiry": captured, "include_source_text": False})["export"]
    with zipfile.ZipFile(workflows.export_artifact(exported["export_id"])) as bundle:
        records = json.loads(bundle.read("recorded_analysis.json"))
        assert set(records) == set(original)
        assert b"The red house remembers." not in bundle.read("recorded_analysis.json")
        for identifier, entry in records.items():
            assert entry["sha256"] == digest(entry["record"])
            assert entry["original_document_sha256"] == original[identifier]["sha256"]
            assert entry["record"].get("evidence") == original[identifier]["record"].get("evidence")
    assert state.advanced.export_records(comparison_ids=[comparison["comparison_id"]]) == original


def test_capture_rejects_changed_text_and_foreign_project_transformations(tmp_path):
    state, _, project, _, _ = setup(tmp_path)
    other = state.workspace.create_project("Other inquiry")["project_id"]
    session = state.workspace.create_session(other, "Other session")
    saved = state.transformations.record(event(model(), model("earth"), session_id=session["session_id"]))
    with pytest.raises(WispError) as exc:
        state.change(project, "capture", request(name="Wrong project", text="earth", transformation_event_ids=[saved["event_id"]]))
    assert exc.value.code == "inquiry_capture_project"
    with pytest.raises(WispError, match="exact captured"):
        state.change(other, "capture", request(name="Changed draft", text="different", transformation_event_ids=[saved["event_id"]]))
    assert state.get(project)["revision"] == 0 and state.get(other)["revision"] == 0


def test_preparation_retained_selection_and_replay_are_offline_and_never_reactivate(tmp_path):
    state, workflows, project, refs, _ = setup(tmp_path)
    state.change(project, "pair", request(passages=refs[:1]))
    body = {"name": "Retained", "passages": refs[:1], "expected_revision": 1, "request_id": "frozen"}
    frozen = state.freeze_job(project, "wordbank", body, workflows.preparation_request)
    state.analysis.passage = lambda *_: (_ for _ in ()).throw(AssertionError("Retained evidence must not reload current source"))
    first = workflows.prepare(frozen)
    state.change(project, "pair", request(1, "cleared", passages=[]))
    assert state.freeze_job(project, "wordbank", body, workflows.preparation_request) == frozen
    assert workflows.prepare(frozen) == first
    assert not state.get(project)["adoptions"]
    with pytest.raises(WispError):
        state.change(project, "adopt", request(2, "stale", preview_id=first["preview"]["preview_id"]))


def test_backup_verification_checks_inquiry_history_authority_hashes(tmp_path):
    state, _, project, refs, cache = setup(tmp_path)
    state.change(project, "note", request(text="Original observation", passages=refs[:1]))
    with state.workspace._write_connection() as connection:
        connection.execute("DROP TRIGGER inquiry_revisions_no_update")
        connection.execute("UPDATE inquiry_revisions SET payload='{}' WHERE project_id=?", (project,))
    backups = WorkspaceBackup(cache.root, DataOperationGate())
    with pytest.raises(WispError) as exc:
        backups.create(backup_id="backup-" + "b" * 32, name="Corrupt evidence", include_sources=False, include_vectors=False)
    assert exc.value.code == "backup_record_corrupt"


def test_completed_draft_probe_selection_keeps_real_query_and_refuses_unhighlighted_passage(tmp_path):
    state, workflows, project, refs, _ = setup(tmp_path)
    state.advanced = InquiryAnalysis(state.analysis)
    probe = state.advanced.create_probe(refs[0]["experiment_id"], {"text": "red", "version_label": "My line", "input_role": "selected_text", "top_k": 1})
    selected = {**refs[0], "probe_id": probe["probe_id"]}
    preview = prepare(state, workflows, project, [selected])
    origin = preview["passages"][0]["origin"]
    assert origin["kind"] == "query" and origin["query_kind"] == "composition_probe"
    assert origin["query"]["text"] == "red" and origin["rank"] == 1
    candidate = preview["wordbank"]["candidates_by_pos"]["NOUN"][0]
    assert candidate["provenance"][0]["probe_id"] == probe["probe_id"]
    assert candidate["provenance"][0]["query_score"] == pytest.approx(1)
    with pytest.raises(WispError, match="not highlighted"):
        state.passages([{**refs[1], "probe_id": probe["probe_id"]}])
    with pytest.raises(WispError, match="either one"):
        state.passages([{**selected, "query_experiment_id": refs[0]["experiment_id"]}])


def test_readable_report_freezes_legacy_search_trail_pdf_location_and_offline_source(tmp_path):
    from .test_candidate_store import retrieval
    state, workflows, project, _, _ = setup(tmp_path)
    original_record = retrieval(workflows.retrievals)
    # Use the existing immutable retrieval pipeline with a PDF-style observed
    # passage and a real source match; all content remains invented.
    raw = deepcopy(original_record)
    for field in ("retrieval_id", "snapshot_sha256", "created_at"):
        raw.pop(field, None)
    raw["books"] = [{"book_id": "book-one", "title": "Invented PDF", "matches": [{"paragraph_id": "p1", "chunk_id": "p1", "section_id": "s1", "section_label": "Section one", "text": "relay secret full source", "source": {"page_index": 4, "page_label": "iii"}, "rank": 1, "score": .6}]}]
    candidate = raw["candidates_by_pos"]["NOUN"][0]
    candidate["provenance"] = [{"book_id": "book-one", "paragraph_id": "p1", "section_id": "s1", "rank": 1, "score": .6}]
    saved_retrieval = workflows.retrievals.record(raw, input_probe="moonlight", indexes=[], extraction_model="invented")
    candidate = saved_retrieval["candidates_by_pos"]["NOUN"][0]
    saved = state.transformations.record(event(model(), model("relay", candidate)))
    captured = state.change(project, "capture", request(name="Legacy choice", text="relay", transformation_event_ids=[saved["event_id"]]))
    workflows.retrievals.get = lambda *_: (_ for _ in ()).throw(AssertionError("Report must use captured source trail"))
    report = workflows.report(captured)
    assert "moon → relay" in report["markdown"]
    assert "Invented PDF — Section one · PDF page 5 · printed label iii" in report["markdown"]
    assert "moonlight" in report["markdown"] and "similarity 0.6" in report["markdown"]
    assert "secret full source" not in json.dumps(report)
    assert "secret full source" in workflows.report(captured, include_source_text=True)["markdown"]


def test_capture_refuses_cross_stream_and_out_of_order_events(tmp_path):
    state, _, project, _, _ = setup(tmp_path)
    first = state.transformations.record(event(model(), model("earth")))
    second = state.transformations.record(event(model("earth"), model("stars"), expected=1))
    third = state.transformations.record(event(model(), model("stars"), stream_id="draft-" + "f" * 32))
    for values in ([first["event_id"], third["event_id"]], [second["event_id"], first["event_id"]]):
        with pytest.raises(WispError):
            state.change(project, "capture", request(name="Incorrect chain", text="stars" if values[-1] == third["event_id"] else "earth", transformation_event_ids=values))
    captured = state.change(project, "capture", request(name="Correct chain", text="stars", transformation_event_ids=[first["event_id"], second["event_id"]]))
    assert captured["captures"][0]["history_scope"].endswith("revision 1")


def test_lens_only_context_is_explicitly_capturable_without_a_poem(tmp_path):
    state, workflows, project, refs, _ = setup(tmp_path)
    state.advanced = InquiryAnalysis(state.analysis)
    lens = state.advanced.create_lens(refs[0]["experiment_id"], {"name": "Color contrast", "axes": [{"negative": "red", "positive": "blue"}]})
    captured = state.change(project, "capture", request(name="Current concept lens", text="", lens_ids=[lens["lens_id"]]))
    assert captured["captures"][0]["kind"] == "research_context"
    report = workflows.report(captured)
    assert "Color contrast" in report["markdown"] and "X: “red” → “blue”" in report["markdown"]
    assert "No display stretching or orthogonalization" in report["markdown"]
