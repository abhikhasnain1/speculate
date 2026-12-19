"""Build a private Speculate (Electron) Windows candidate into a new external directory.

Use the validated build virtual environment (PyInstaller, the engine's dependencies) with Node 24 on PATH. No model
corpus or user workspace is copied, the build never touches the repository's node_modules, and the output must be outside
every Git worktree.

Steps: freeze the engine (PyInstaller, as before) -> copy the desktop sources to <output>/desktop-build and `npm ci` there
(so a developer's node_modules in use elsewhere is never deleted) -> build the renderer, preload and main process (the MSW
mock is stripped from main.cjs) -> generate licence notices -> stage engine, licences, notices and speculate-build.json
(file hashes) -> electron-builder (win-unpacked, zip, NSIS; unsigned) -> verify the packages -> write release-manifest.json
-> run the engine and release smokes (skip with --skip-smokes).
"""
from __future__ import annotations

import argparse
import hashlib
from importlib import metadata
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import zipfile
from datetime import datetime, timezone

REPOSITORY = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from generate_notices import build_notices, validate_notices
from release_support import PRODUCT_NAME, numeric_version, refuse_reparse_ancestors, validate_build_id, version_resource, verify_speculate_package
ENGINE = REPOSITORY / "engine"
DESKTOP = REPOSITORY / "desktop"
sys.path.insert(0, str(ENGINE))
from wisp_slice.runtime import ENGINE_VERSION, PROTOCOL_VERSION, SCHEMA_VERSIONS
from wisp_slice.storage import _reject_trackable_worktree_location

# Engine-side zine PDFs instance Inter from these TTFs (reportlab cannot embed a variable font). They live in the
# engine's own resources (wisp_slice/resources/fonts/inter), which engine.spec bundles verbatim, so they are already
# hashed with the rest of the resources; this list only makes a missing or empty file an explicit error.
ENGINE_ZINE_FONTS = ["Inter-Variable.ttf", "Inter-Italic-Variable.ttf", "OFL-Inter.txt"]
# Desktop files copied for the build (never node_modules, previous build output, tests or test results).
DESKTOP_SKIP = {"node_modules", "dist", "dist-electron", "release", "test-results", "playwright-report", "tests", ".git"}


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def active_distributions():
    """Resolve the active installation when a build venv shadows a system package."""
    seen, result = set(), []
    for item in metadata.distributions():
        name = item.metadata.get("Name")
        if not name:
            continue
        key = name.casefold().replace("_", "-")
        if key not in seen:
            seen.add(key)
            result.append(metadata.distribution(name))
    return result


def engine_receipt(build_id):
    sources = list((ENGINE / "wisp_slice").rglob("*.py"))
    sources += [ENGINE / "pyproject.toml", REPOSITORY / "packaging" / "windows" / "engine_entry.py",
                REPOSITORY / "packaging" / "windows" / "engine.spec"]
    # engine.spec bundles this directory verbatim. Its fonts and other data
    # affect engine output just as code does, so they must invalidate reuse.
    resource_root = ENGINE / "wisp_slice" / "resources"
    if not resource_root.is_dir():
        raise RuntimeError("The bundled engine resources directory is missing.")
    pending = [resource_root]
    while pending:
        path = pending.pop()
        info = path.lstat()
        if path.is_symlink() or getattr(path, "is_junction", lambda: False)():
            raise RuntimeError("Bundled engine resources must not contain links or junctions.")
        if stat.S_ISDIR(info.st_mode):
            pending.extend(path.iterdir())
            continue
        if not stat.S_ISREG(info.st_mode):
            raise RuntimeError("Bundled engine resources must be regular files.")
        sources.append(path)
    for name in ENGINE_ZINE_FONTS:
        path = resource_root / "fonts" / "inter" / name
        if not path.is_file() or path.stat().st_size == 0:
            raise RuntimeError("A required zine font is missing or empty: " + name)
    for required in ("fonts/DejaVuSansMono.ttf", "fonts/LICENSE_DEJAVU"):
        path = resource_root / required
        if not path.is_file() or path.stat().st_size == 0:
            raise RuntimeError("A required bundled engine resource is missing or empty: " + required)
    source_hash = hashlib.sha256()
    for path in sorted(set(sources), key=lambda item: item.relative_to(REPOSITORY).as_posix()):
        source_hash.update(path.relative_to(REPOSITORY).as_posix().encode("utf-8") + b"\0")
        source_hash.update(bytes.fromhex(sha(path)))
    versions = {item.metadata["Name"]: item.version for item in active_distributions()}
    environment = json.dumps({"python": sys.version, "packages": versions}, sort_keys=True).encode("utf-8")
    return {"format_version": 1, "build_id": build_id, "source_sha256": source_hash.hexdigest(),
            "environment_sha256": hashlib.sha256(environment).hexdigest()}


def run(command, *, cwd=None, log=None, environment=None):
    if log:
        with log.open("w", encoding="utf-8") as stream:
            subprocess.run(command, cwd=cwd, env=environment, stdout=stream, stderr=subprocess.STDOUT, check=True)
    else:
        subprocess.run(command, cwd=cwd, env=environment, check=True)


def stamp_executable(executable, version, description, log_root):
    from PyInstaller.utils.win32 import versioninfo
    resource = log_root / (executable.stem + "-version.txt")
    resource.write_text(version_resource(version, filename=executable.name, description=description), encoding="utf-8")
    value = versioninfo.load_version_info_from_text_file(str(resource))
    versioninfo.write_version_info_to_executable(str(executable), value)


def find_tool(name):
    found = shutil.which(name)
    if not found:
        raise RuntimeError(name + " was not found on PATH (Node 24 and npm are required).")
    return found


def copy_desktop(destination):
    """Copy the desktop sources (including uncommitted work in this checkout) without node_modules or old output."""
    def skip(directory, names):
        if Path(directory) == DESKTOP:
            return [name for name in names if name in DESKTOP_SKIP or name.endswith(".tsbuildinfo")]
        return []
    shutil.copytree(DESKTOP, destination, ignore=skip)


def stage_package(stage, *, frozen, logs, python_license, release_version):
    """engine/, licenses/ and START_HERE.txt: the files this project adds beside the Electron runtime."""
    shutil.copytree(frozen, stage / "engine")
    stamp_executable(stage / "engine" / "wisp-engine.exe", release_version, PRODUCT_NAME + " local processing engine", logs)
    shutil.copy2(HERE / "START_HERE.txt", stage / "START_HERE.txt")
    notices = stage / "licenses"
    notices.mkdir()
    for name in ("PYPDFIUM2_ATTRIBUTION.txt", "PYPDFIUM2_BSD_3_CLAUSE.txt"):
        shutil.copy2(HERE / "notices" / name, notices / name)
    for name in ("OFL-Inter.txt", "OFL-Newsreader.txt", "OFL-Fraunces.txt", "OFL-JetBrainsMono.txt",
                 "OFL-ArchivoBlack.txt"):
        shutil.copy2(DESKTOP / "assets" / "fonts" / name, notices / name)
    shutil.copy2(ENGINE / "wisp_slice" / "resources" / "fonts" / "LICENSE_DEJAVU", notices / "LICENSE_DEJAVU.txt")
    shutil.copy2(python_license, notices / "PYTHON_LICENSE.txt")
    # Speculate's own licences: GPL-3.0-or-later for the code, CC BY 4.0 for its own icons, sounds and docs.
    shutil.copy2(REPOSITORY / "LICENSE", notices / "SPECULATE_LICENSE_GPL-3.0.txt")
    shutil.copy2(REPOSITORY / "NOTICE", notices / "SPECULATE_NOTICE.txt")
    shutil.copy2(REPOSITORY / "LICENSES" / "CC-BY-4.0.txt", notices / "SPECULATE_CC-BY-4.0.txt")
    # Installed distributions' licence/notice files: the complete build environment, so an optional import's notice
    # is not omitted.
    for distribution in active_distributions():
        name = distribution.metadata.get("Name", "unknown")
        safe_name = "".join(character if character.isalnum() or character in "-_." else "_" for character in name)
        for relative in distribution.files or ():
            source = Path(distribution.locate_file(relative))
            if source.is_file() and any(word in str(relative).lower() for word in ("license", "copyright", "notice", "copying")) and source.stat().st_size < 2 * 1024 * 1024:
                destination = notices / "python" / safe_name / source.name
                destination.parent.mkdir(parents=True, exist_ok=True)
                if destination.exists() and sha(destination) != sha(source):
                    destination = destination.with_name(sha(source)[:12] + "-" + destination.name)
                shutil.copy2(source, destination)


def inventory(stage):
    entries = []
    for path in sorted(stage.rglob("*")):
        if path.is_file() and (path.relative_to(stage).parts[0] in ("engine", "licenses") or path.name == "START_HERE.txt"):
            entries.append({"path": path.relative_to(stage).as_posix(), "size": path.stat().st_size, "sha256": sha(path)})
    return entries


FORBIDDEN_MODULES = ("fitz", "pymupdf", "pymupdfb", "_mupdf", "mupdf")


def audit_frozen_engine(frozen):
    """Fail if a GPL/AGPL module or distribution (LGPL excluded) ended up in the frozen engine directory."""
    import re
    problems = []
    for path in frozen.rglob("*"):
        name = path.name.lower()
        stem = name.split(".")[0]
        if stem in FORBIDDEN_MODULES or name.startswith(("pymupdf", "mupdf")):
            problems.append("forbidden module or library: " + path.relative_to(frozen).as_posix())
        if path.name in ("METADATA", "PKG-INFO") and path.parent.name.endswith((".dist-info", ".egg-info")):
            head = path.read_text(encoding="utf-8", errors="replace").split("\n\n", 1)[0]
            licence = " ".join(line for line in head.splitlines() if line.startswith(("License", "Classifier: License")))
            # GPL with the GCC Runtime Library Exception is approved (2026-11-19): it ships inside other programs
            # without copyleft obligations. Strip it before the check so every other GPL still fails the build.
            licence = re.sub(r"GPL-3\.0(?:-or-later)?\s+WITH\s+GCC-exception-3\.1", "", licence, flags=re.I)
            if re.search(r"(?<!L)GPL|Affero|AGPL", licence, re.I) and not re.search(r"LGPL|Lesser", licence, re.I):
                problems.append("GPL/AGPL distribution: " + path.parent.name)
    if problems:
        raise RuntimeError("The frozen engine contains copyleft components: " + "; ".join(problems[:10]))
    return {"checked": True, "forbidden_modules": list(FORBIDDEN_MODULES)}


def verify_zip(zip_path, scratch):
    """Extract the evaluation zip and check it exactly like a delivered folder."""
    target = scratch / "zip-check"
    with zipfile.ZipFile(zip_path) as archive:
        bad = archive.testzip()
        if bad:
            raise RuntimeError("The zip is corrupt at " + bad)
        archive.extractall(target)
    manifest = verify_speculate_package(target)
    shutil.rmtree(target)
    return manifest


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--build-id", required=True)
    parser.add_argument("--release-version", default="0.4.0.0", help="Four-part Windows file/product version; does not alter API compatibility. The first three parts are the package version.")
    parser.add_argument("--engine-dist", type=Path, help="Reuse an already verified frozen engine directory.")
    parser.add_argument("--skip-smokes", action="store_true")
    options = parser.parse_args()
    validate_build_id(options.build_id)
    numeric_version(options.release_version)
    package_version = ".".join(options.release_version.split(".")[:3])
    output = refuse_reparse_ancestors(options.output).resolve()
    _reject_trackable_worktree_location(output)
    node, npm, npx = find_tool("node"), find_tool("npm.cmd" if os.name == "nt" else "npm"), find_tool("npx.cmd" if os.name == "nt" else "npx")
    output.mkdir(parents=True, exist_ok=False)
    logs = output / "build-logs"
    logs.mkdir()
    receipt = engine_receipt(options.build_id)
    receipt_path = logs / "wisp-engine-build.json"
    receipt_path.write_text(json.dumps(receipt, indent=2), encoding="utf-8")

    # 1. Engine (PyInstaller one-dir).
    if options.engine_dist:
        frozen = options.engine_dist.resolve()
        existing = frozen / "_internal" / "wisp-engine-build.json"
        if not existing.is_file() or json.loads(existing.read_text(encoding="utf-8")) != receipt:
            raise RuntimeError("The reused engine does not match this build, engine source and dependency environment. Freeze it again.")
    else:
        freeze_environment = dict(os.environ, WISP_ENGINE_BUILD_RECEIPT=str(receipt_path))
        run([sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--distpath", str(output / "frozen"),
             "--workpath", str(output / "freeze-work"), str(HERE / "engine.spec")],
            log=logs / "freeze.log", environment=freeze_environment)
        frozen = output / "frozen" / "wisp-engine"
        if engine_receipt(options.build_id) != receipt:
            raise RuntimeError("Engine source or dependencies changed during freezing. Repeat with a stable checkpoint.")

    copyleft_audit = audit_frozen_engine(frozen)
    (logs / "copyleft-audit.json").write_text(json.dumps(copyleft_audit), encoding="utf-8")
    print("Copyleft audit of the frozen engine: clean")

    # 2. Desktop: a clean copy and `npm ci` (never the checkout's node_modules, which other processes may be using).
    build = output / "desktop-build"
    copy_desktop(build)
    run([npm, "ci", "--prefer-offline", "--no-audit", "--no-fund"], cwd=build, log=logs / "npm-ci.log")
    if not (build / "node_modules" / "electron" / "dist" / "electron.exe").is_file():
        run([npm, "run", "setup:electron"], cwd=build, log=logs / "setup-electron.log")
    environment = dict(os.environ, SPECULATE_STRIP_MOCK="1")
    for name in ("VITE_DEV_SERVER_URL", "SPECULATE_MOCK", "SPECULATE_ENGINE_URL", "VITE_SPECULATE_MOCK"):
        environment.pop(name, None)
    run([npm, "run", "build"], cwd=build, log=logs / "desktop-build.log", environment=environment)
    main_bundle = (build / "dist-electron" / "main.cjs").read_text(encoding="utf-8")
    chunks = "".join(path.read_text(encoding="utf-8", errors="replace") for path in (build / "dist-electron").glob("*.cjs"))
    if "setupServer" in chunks or "require(\"msw" in chunks or "msw/node" in chunks or "createMock" in chunks:
        raise RuntimeError("The production main process still contains the mock engine (MSW).")

    # 3. Licence notices, then the staged files and the manifest the app verifies at every launch.
    stage = output / "stage"
    stage.mkdir()
    python_license = Path(sys.base_prefix) / "LICENSE.txt"
    if not python_license.is_file():
        raise RuntimeError("The validated Python runtime license is missing.")
    stage_package(stage, frozen=frozen, logs=logs, python_license=python_license, release_version=options.release_version)
    notices = build_notices(build_id=options.build_id, repository=REPOSITORY, desktop=build, node=node,
                            distributions=active_distributions(), engine_resources=ENGINE / "wisp_slice" / "resources",
                            python_license=python_license)
    validate_notices(notices)
    (stage / "notices.json").write_text(json.dumps(notices, indent=1), encoding="utf-8")
    versions = {item.metadata["Name"]: item.version for item in active_distributions()}
    (logs / "build-environment.json").write_text(json.dumps({"python": sys.version, "packages": dict(sorted(versions.items()))}, indent=2), encoding="utf-8")
    commit = subprocess.check_output(["git", "-C", str(REPOSITORY), "rev-parse", "HEAD"], text=True).strip()
    manifest = {"format_version": 1, "build_id": options.build_id, "frontend_version": ENGINE_VERSION,
                "engine_version": ENGINE_VERSION, "protocol_version": PROTOCOL_VERSION,
                "schema_versions": SCHEMA_VERSIONS, "engine_path": "engine/wisp-engine.exe", "files": inventory(stage),
                "engine_source_sha256": receipt["source_sha256"], "engine_environment_sha256": receipt["environment_sha256"],
                "distribution": "private-evaluation", "signing": "unsigned",
                "release_version": options.release_version, "target_os": "windows", "architecture": "x86_64",
                "built_at": datetime.now(timezone.utc).isoformat(), "source_commit": commit, "shell": "electron"}
    (stage / "speculate-build.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    # 4. electron-builder. It refuses Electron and itself under "dependencies"; the copy's package.json moves every
    # dependency to devDependencies (the bundle needs no node_modules at run time). The checkout is untouched.
    package_json = build / "package.json"
    meta = json.loads(package_json.read_text(encoding="utf-8"))
    meta["devDependencies"] = {**meta.pop("dependencies", {}), **meta.get("devDependencies", {})}
    meta["author"] = PRODUCT_NAME + " project"
    package_json.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    release = output / "release"
    builder_environment = dict(os.environ, SPECULATE_STAGE="../stage", CSC_IDENTITY_AUTO_DISCOVERY="false")
    for name in ("CSC_LINK", "CSC_KEY_PASSWORD", "WIN_CSC_LINK", "WIN_CSC_KEY_PASSWORD"):
        builder_environment.pop(name, None)
    run([npx, "electron-builder", "--win", "dir", "zip", "nsis", "--x64", "--publish", "never",
         "--config.directories.output=" + str(release), "--config.extraMetadata.version=" + package_version],
        cwd=build, log=logs / "electron-builder.log", environment=builder_environment)
    unpacked = release / "win-unpacked"
    zip_path = release / f"Speculate-{package_version}-win-x64.zip"
    setup_path = release / f"Speculate-Setup-{package_version}.exe"
    for required in (unpacked / "Speculate.exe", zip_path, setup_path):
        if not required.is_file():
            raise RuntimeError("electron-builder did not produce " + required.name)

    # 5. Verify what was produced and record hashes.
    verify_speculate_package(unpacked)
    verify_zip(zip_path, output)
    artifacts = {path.name: {"size": path.stat().st_size, "sha256": sha(path)} for path in (zip_path, setup_path)}
    report = {"format_version": 1, "build_id": options.build_id, "release_version": options.release_version,
              "built_at": manifest["built_at"], "source_commit": commit, "artifacts": artifacts,
              "executable": "win-unpacked/Speculate.exe", "executable_sha256": sha(unpacked / "Speculate.exe"),
              "engine_sha256": sha(unpacked / "engine" / "wisp-engine.exe"),
              "notices": {"components": len(notices["components"]), "sha256": sha(unpacked / "resources" / "notices.json")},
              "signing": "unsigned", "distribution": "private-evaluation", "copyleft_audit": "clean",
              "smokes": "skipped" if options.skip_smokes else "pending"}
    report_path = output / "release-manifest.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    # 6. Smokes: the frozen engine, then the delivered Speculate.exe in a new invented profile.
    if not options.skip_smokes:
        run([sys.executable, str(HERE / "smoke_engine.py"), "--engine", str(unpacked / "engine" / "wisp-engine.exe")], log=logs / "smoke-engine.log")
        run([sys.executable, str(HERE / "smoke_release.py"), "--app", str(unpacked / "Speculate.exe"),
             "--node-modules", str(output / "desktop-build" / "node_modules")], log=logs / "smoke-release.log")
        report["smokes"] = "passed"
        report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"package": str(unpacked / "Speculate.exe"), "zip": str(zip_path), "zip_sha256": artifacts[zip_path.name]["sha256"],
                      "installer": str(setup_path), "manifest": str(report_path)}))


if __name__ == "__main__":
    main()
