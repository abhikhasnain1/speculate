"""Exercise a real owned worker using only an invented external workspace."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time

import httpx

HERE = Path(__file__).resolve().parent
REPOSITORY = HERE.parents[1]
ENGINE = REPOSITORY / "spikes" / "rapid_epub_slice" / "engine"
sys.path.insert(0, str(ENGINE))


def wait_handshake(process, launch):
    deadline = time.monotonic() + 60
    while not (launch / "handshake.json").exists():
        if (launch / "failure.json").exists():
            failure = json.loads((launch / "failure.json").read_text())
            raise RuntimeError(failure["code"] + ": " + failure["message"])
        if process.poll() is not None:
            raise RuntimeError("Engine exited before handshake; code " + str(process.returncode))
        if time.monotonic() > deadline:
            raise RuntimeError("Engine handshake timed out")
        time.sleep(0.05)
    return json.loads((launch / "handshake.json").read_text())


def parent_exit_smoke(root, base_command, environment, build_id):
    from wisp_slice.runtime_security import ParentProcess
    launch = root / ("wisp-launch-" + secrets.token_hex(24))
    child_command = base_command + ["--run-dir", str(launch), "--build-id", build_id, "--data-root", str(root / "orphan-workspace")]
    # The temporary parent owns exactly this worker. Its only purpose is to exit
    # without making an HTTP shutdown request, exercising the production watcher.
    program = "import os,subprocess,time; subprocess.Popen(" + repr(child_command) + "+['--parent-pid',str(os.getpid())], creationflags=" + str(subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0) + "); time.sleep(120)"
    parent = subprocess.Popen([sys.executable, "-c", program], cwd=root, env=environment,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                              creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
    child = None
    try:
        handshake = wait_handshake(parent, launch)
        child = ParentProcess(handshake["pid"])
        parent.terminate()
        parent.wait(10)
        deadline = time.monotonic() + 20
        while child.alive() and time.monotonic() < deadline:
            time.sleep(0.1)
        assert not child.alive(), "Owned worker survived parent exit"
        assert not (launch / "handshake.json").exists()
    finally:
        if parent.poll() is None:
            parent.kill()
            parent.wait(10)
        if child:
            child.close()


def v2_smoke(client, root):
    """The redesigned app's /v2 surface through the same authenticated worker, in the invented profile."""
    assert client.get("/v2/models").status_code == 200, "v2 models"
    health = client.get("/v2/models").json()
    assert "models" in health and "health" in health
    created = client.post("/v2/texts", json={"title": "Invented smoke text", "authors": ["Synthetic Author"],
                                             "text": "Silver birds sing.\n\nQuiet stars wait.", "detect_pages": False})
    assert created.status_code == 201, created.text
    text_id = created.json()["text"]["id"]
    variant = client.post("/v2/texts/" + text_id + "/variants", json={"name": "smoke"})
    assert variant.status_code == 201, variant.text
    tagged = client.post("/v2/variants/" + variant.json()["variant"]["id"] + "/tag", json={})
    assert tagged.status_code == 200, tagged.text
    assert sum(1 for token in tagged.json()["tokens"] if token["is_word"]) >= 5, "bundled English tagging"
    # LemmInflect and its bundled dictionary work in the frozen engine: "sing" has the irregular past "sang".
    sang = client.get("/v2/variants/" + variant.json()["variant"]["id"] + "/language", params={"char_start": 13, "char_end": 17})
    assert sang.status_code == 200, sang.text
    assert "sang" in [form["form"] for form in sang.json()["forms"]], "LemmInflect word forms (bundled data files)"
    assert client.get("/v2/texts").json()["texts"][0]["id"] == text_id
    assert client.get("/v2/databases").json()["databases"] == []
    zine = client.post("/v2/zines", json={"title": "Invented smoke zine", "format": "reader", "page_size": "A6"})
    assert zine.status_code == 201, zine.text
    assert [z["id"] for z in client.get("/v2/zines").json()["zines"]] == [zine.json()["zine"]["id"]]
    zine_id = zine.json()["zine"]["id"]
    fetched = client.get("/v2/zines/" + zine_id).json()["zine"]
    assert fetched["version"] == 2 and fetched["page_count"] == 2 and fetched["finished_size_mm"]["w_mm"] > 0, "freeform zine model"
    past = client.get("/v2/variants/" + variant.json()["variant"]["id"], params={"revision": 0})
    assert past.status_code == 200 and past.json()["variant"]["revision"] == 0, "variant read at a revision"
    assert (root / "workspace-speculate-v2" / "speculate.sqlite").is_file(), "v2 data root beside the isolated workspace"


def layout_smoke(engine, root, environment):
    """The engine imports umap, numba and scikit-learn and runs a tiny UMAP fit (60 random points, 15 neighbours, seed
    1337). Those are imported only when a layout job runs, so a frozen build that missed them would otherwise pass."""
    result_file = root / "layout-self-test.json"
    command = [str(engine) if engine else sys.executable] + ([] if engine else [str(HERE / "engine_entry.py")])
    done = subprocess.run(command + ["--self-test-layout", str(result_file)], cwd=root, env=environment,
                          capture_output=True, timeout=300,
                          creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
    result = json.loads(result_file.read_text()) if result_file.is_file() else {"ok": False, "error": "no result file; exit " + str(done.returncode)}
    assert done.returncode == 0 and result["ok"], "UMAP layout self-test failed in the " + ("frozen" if engine else "source") + " engine: " + str(result.get("error"))
    assert result["n_neighbors"] == 15 and result["seed"] == 1337
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", type=Path)
    options = parser.parse_args()
    root = Path(tempfile.mkdtemp(prefix="WispEngineSmoke-"))
    launch = root / ("wisp-launch-" + secrets.token_hex(24))
    build_id = "invented-runtime-smoke"
    if options.engine:
        build_id = json.loads((options.engine.resolve().parent / "_internal" / "wisp-engine-build.json").read_text())["build_id"]
    base_command = [str(options.engine)] if options.engine else [sys.executable, "-m", "wisp_slice.runtime_entry"]
    command = base_command + ["--run-dir", str(launch), "--parent-pid", str(os.getpid()), "--build-id", build_id, "--data-root", str(root / "workspace")]
    environment = dict(os.environ)
    environment["PYTHONPATH"] = str(ENGINE)
    process = subprocess.Popen(command, cwd=root, env=environment, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
    try:
        handshake = wait_handshake(process, launch)
        assert handshake["pid"] == process.pid
        assert handshake["parent_pid"] == os.getpid()
        assert not list((root / "workspace").glob("*.sqlite3"))
        with httpx.Client(base_url=f'http://127.0.0.1:{handshake["port"]}', timeout=45, trust_env=False) as client:
            assert client.get("/v1/health").status_code == 401
            client.headers["Authorization"] = "Bearer " + handshake["token"]
            assert client.get("/v1/health").json()["state"] == "BOOTSTRAP"
            payload = {key: handshake[key] for key in ("instance_nonce", "frontend_version", "engine_version", "protocol_version", "build_id", "schema_versions")}
            response = client.post("/v1/bootstrap/initialize", json={**payload, "client_request_id": "invented-first-launch"})
            assert response.status_code == 200, response.text
            response = client.post("/v1/projects", json={"name": "Invented smoke project"})
            assert response.status_code == 201, response.text
            response = client.post("/v1/poems/tag", json={"text": "Silver birds sing.", "occurrences": [
                {"occurrence": 0, "start": 0, "end": 6}, {"occurrence": 1, "start": 7, "end": 12}, {"occurrence": 2, "start": 13, "end": 17}]})
            assert response.status_code == 200, response.text
            assert len(response.json()["occurrences"]) == 3
            duplicate_launch = root / ("wisp-launch-" + secrets.token_hex(24))
            duplicate_command = base_command + ["--run-dir", str(duplicate_launch), "--parent-pid", str(os.getpid()), "--build-id", build_id, "--data-root", str(root / "workspace")]
            duplicate = subprocess.run(duplicate_command, cwd=root, env=environment, capture_output=True, timeout=20,
                                       creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
            assert duplicate.returncode == 3
            assert json.loads((duplicate_launch / "failure.json").read_text())["code"] == "workspace_in_use"
            assert client.get("/v1/health").json()["state"] == "READY"
            v2_smoke(client, root)
            response = client.post("/v1/shutdown", json={"instance_nonce": handshake["instance_nonce"]})
            assert response.status_code == 200, response.text
        process.wait(timeout=20)
        assert process.returncode == 0
        assert not (launch / "handshake.json").exists()
        output, errors = process.communicate()
        assert handshake["token"].encode() not in output + errors
        parent_exit_smoke(root, base_command, environment, build_id)
        layout_versions = layout_smoke(options.engine, root, environment)
        if options.engine:
            wrong_launch = root / ("wisp-launch-" + secrets.token_hex(24))
            wrong_root = root / "wrong-build-workspace"
            wrong = subprocess.run(base_command + ["--run-dir", str(wrong_launch), "--parent-pid", str(os.getpid()),
                                  "--build-id", "invented-wrong-build", "--data-root", str(wrong_root)],
                                   cwd=root, env=environment, capture_output=True, timeout=20,
                                   creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
            assert wrong.returncode == 3
            assert json.loads((wrong_launch / "failure.json").read_text())["code"] == "engine_build_mismatch"
            assert not wrong_root.exists()
        print(json.dumps({"passed": True, "layout": layout_versions, "mode": "frozen" if options.engine else "source", "workspace": str(root),
                          "checks": ["private handshake", "authentication", "bootstrap without database writes", "compatible initialization", "canonical save", "bundled English tagging", "LemmInflect word forms", "second-writer refusal", "/v2 health, texts, variants, tagging, databases and zines", "freeform zine and variant revision read", "graceful shutdown", "parent-exit cleanup", "credential-free output", "umap, numba and scikit-learn import and fit a tiny layout"] + (["embedded build identity refusal"] if options.engine else [])}))
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(10)


if __name__ == "__main__":
    main()
