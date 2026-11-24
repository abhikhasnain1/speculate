"""Check the delivered Speculate.exe (Electron) in a new invented profile, hidden, exiting by itself.

Verifies the package hashes, launches Speculate.exe through Playwright's _electron with SPECULATE_HIDDEN=1 (no window is
ever shown), waits until the engine is ready, quits normally, then checks schema creation, release of the workspace
lock, that no engine process survives, and that the runtime logs contain no ERROR line.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

REPOSITORY = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(REPOSITORY / "spikes" / "rapid_epub_slice" / "engine"))
from release_support import verify_speculate_package
from wisp_slice.errors import WispError
from wisp_slice.runtime import SCHEMA_VERSIONS, preflight_schemas
from wisp_slice.runtime_security import DataRootLock

DESKTOP = REPOSITORY / "spikes" / "rapid_epub_slice" / "desktop"


def stop_started_app(package: Path, since: float) -> None:
    """Kill every process of this package (the app, its helpers and its engine) that started after `since`. The checks
    below assert that the app exited by itself; when one fails, or the driver hangs or is killed mid-run, a hidden
    Speculate.exe must not be left behind. Matching by folder and start time touches nothing else."""
    if os.name != "nt":
        return
    script = ("$since = [DateTimeOffset]::FromUnixTimeSeconds(" + str(int(since)) + ").LocalDateTime; "
              "$root = '" + str(package).replace("'", "''") + "\\'; "
              "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($root, "
              "[StringComparison]::OrdinalIgnoreCase) -and $_.CreationDate -ge $since } | "
              "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }")
    subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], capture_output=True, timeout=60,
                   creationflags=subprocess.CREATE_NO_WINDOW)


def run(options) -> None:
    app = options.app.resolve()
    package = app.parent
    manifest = verify_speculate_package(package, executable=app.name)
    node = shutil.which("node")
    assert node, "node was not found on PATH"
    candidates = ([options.node_modules.resolve()] if options.node_modules else []) + [DESKTOP / "node_modules"]
    node_modules = next((c for c in candidates if (c / "@playwright" / "test").is_dir()), None)
    assert node_modules, ("Playwright (@playwright/test) was not found. Looked in: " + ", ".join(str(c) for c in candidates)
                          + ". Pass --node-modules <dir> (build_candidate.py uses <output>/desktop-build/node_modules) or run npm ci in "
                          + str(DESKTOP))
    root = Path(tempfile.mkdtemp(prefix="SpeculateReleaseSmoke-"))
    workspace, logs, temp = root / "workspace", root / "logs", root / "temp"
    for folder in (root / "Roaming", root / "Local", logs, temp):
        folder.mkdir()
    environment = {"WISP_DATA_DIR": str(workspace), "APPDATA": str(root / "Roaming"), "LOCALAPPDATA": str(root / "Local"),
                   "SPECULATE_LOG_DIR": str(logs), "TEMP": str(temp), "TMP": str(temp)}
    started = time.monotonic()
    result = subprocess.run([node, str(HERE / "smoke_release_driver.mjs"), str(node_modules), str(app), json.dumps(environment)],
                            cwd=root, capture_output=True, text=True, timeout=240, encoding="utf-8",
                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
    assert result.returncode == 0, (result.stdout + result.stderr)[-3000:] + "\nEvidence: " + str(root)
    driver = json.loads(result.stdout.strip().splitlines()[-1])
    assert driver["passed"] and driver["engine"]["mode"] == "packaged" and driver["visible"] is False, driver
    assert all((workspace / (name + ".sqlite3")).is_file() for name in SCHEMA_VERSIONS), "schemas not created: " + str(root)
    deadline = time.monotonic() + 20
    while True:
        try:
            with DataRootLock(workspace):
                preflight_schemas(workspace)
            break
        except WispError as exc:
            if exc.code != "workspace_in_use" or time.monotonic() >= deadline:
                raise
            time.sleep(0.1)
    leftover = subprocess.run(["tasklist", "/FI", "IMAGENAME eq wisp-engine.exe", "/FO", "CSV", "/NH"], capture_output=True, text=True).stdout
    assert not [line for line in leftover.splitlines() if str(package).lower() in line.lower()], "an engine process survived"
    assert not list(temp.glob("wisp-launch-*")), "the engine run directory was not removed"
    log_files = sorted(logs.glob("*.log*"))
    assert log_files, "no runtime log was written: " + str(logs)
    for log in log_files:
        text = log.read_text(encoding="utf-8", errors="replace")
        errors = [line for line in text.splitlines() if " ERROR " in line or "ERROR:" in line or "uncaughtException" in line]
        assert not errors, log.name + ": " + errors[0]
    checks = ["package hashes", "hidden launch", "engine verified and ready", "packaged schema creation", "normal application exit",
              "owned workspace lock release", "valid initialized schemas", "no surviving engine", "clean runtime log (strict ERROR check)"]
    receipt = {"passed": True, "build_id": manifest["build_id"], "checks": checks, "seconds": round(time.monotonic() - started, 1),
               "logs": [log.name for log in log_files], "evidence": str(root)}
    (root / "result.json").write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    print(json.dumps(receipt))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--app", required=True, type=Path)
    parser.add_argument("--node-modules", type=Path, default=None,
                        help="node_modules folder holding @playwright/test (default: the checkout's desktop/node_modules).")
    options = parser.parse_args()
    since = time.time() - 2
    try:
        run(options)
    finally:
        stop_started_app(options.app.resolve().parent, since)


if __name__ == "__main__":
    main()
