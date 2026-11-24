"""Electron package inventory checks and build helpers, with invented files (no registry, no installer)."""
import importlib.util
import json
from pathlib import Path

import pytest

PACKAGING = Path(__file__).resolve().parents[2] / "packaging/windows"


@pytest.fixture
def release_tools(monkeypatch):
    monkeypatch.syspath_prepend(str(PACKAGING))
    import release_support
    return release_support


@pytest.fixture
def invented_package(tmp_path, release_tools):
    root = tmp_path / "win-unpacked"
    owned = {"engine/wisp-engine.exe": b"invented engine", "START_HERE.txt": b"invented instructions",
             "licenses/OFL.txt": b"invented licence"}
    other = {"Speculate.exe": b"invented electron", "resources/app.asar": b"invented bundle",
             "resources/notices.json": b"{}"}
    for name, content in {**owned, **other}.items():
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    manifest = {"format_version": 1, "build_id": "invented-build", "engine_path": "engine/wisp-engine.exe",
                "files": [{"path": n, "size": len(v), "sha256": release_tools.sha256(root / n)} for n, v in owned.items()]}
    (root / "speculate-build.json").write_text(json.dumps(manifest), encoding="utf-8")
    return root, manifest


def test_verified_inventory_rejects_extra_files_and_tampered_content(invented_package, release_tools):
    root, manifest = invented_package
    assert release_tools.verify_speculate_package(root) == manifest
    (root / "engine" / "private-poem.txt").write_text("must never enter a distribution")
    with pytest.raises(ValueError, match="unlisted"):
        release_tools.verify_speculate_package(root)
    (root / "engine" / "private-poem.txt").unlink()
    (root / "START_HERE.txt").write_bytes(b"changed")
    with pytest.raises(ValueError, match="missing or changed"):
        release_tools.verify_speculate_package(root)


@pytest.mark.parametrize("name", ["../outside", "C:/file", "/absolute", "a\\b", "a//b", "a/./b", "a./b", "AUX.txt", "a/name:stream", "a\nline"])
def test_windows_path_attacks_are_refused(name, release_tools):
    with pytest.raises(ValueError):
        release_tools.safe_relative(name)


def test_manifest_cannot_hide_duplicates(invented_package, release_tools):
    root, manifest = invented_package
    manifest["files"].append(dict(manifest["files"][0], path="ENGINE/wisp-engine.exe"))
    (root / "speculate-build.json").write_text(json.dumps(manifest))
    with pytest.raises(ValueError, match="duplicate"):
        release_tools.verify_speculate_package(root)


def test_missing_notices_or_bundle_is_refused(invented_package, release_tools):
    root, _ = invented_package
    (root / "resources" / "notices.json").unlink()
    with pytest.raises(ValueError, match="notices"):
        release_tools.verify_speculate_package(root)


def test_junction_refused_before_target_is_read(invented_package, release_tools, monkeypatch):
    root, _ = invented_package
    target = root / "engine"
    original = Path.iterdir

    def guarded(path):
        if path == target:
            raise AssertionError("Must refuse the junction before enumeration")
        return original(path)
    monkeypatch.setattr(Path, "is_junction", lambda path: path == target, raising=False)
    monkeypatch.setattr(Path, "iterdir", guarded)
    with pytest.raises(ValueError, match="junctions"):
        release_tools.verify_speculate_package(root)


def test_output_ancestor_junction_refused_before_resolution(invented_package, release_tools, monkeypatch, tmp_path):
    root, _ = invented_package
    alias = tmp_path / "alias"
    alias.mkdir()
    original = Path.resolve

    def guarded(path, *args, **kwargs):
        if path == alias / "new-output":
            raise AssertionError("Must refuse junction ancestors before resolving their target")
        return original(path, *args, **kwargs)
    monkeypatch.setattr(Path, "is_junction", lambda path: path == alias, raising=False)
    monkeypatch.setattr(Path, "resolve", guarded)
    with pytest.raises(ValueError, match="junctions"):
        release_tools.safe_new_output(root, alias / "new-output")


def test_output_cannot_alias_source_or_reuse_directory(invented_package, release_tools, tmp_path):
    root, _ = invented_package
    for target in (root, root / "output", root / "engine" / ".." / "output"):
        with pytest.raises(ValueError):
            release_tools.safe_new_output(root, target)
    used = tmp_path / "used"
    used.mkdir()
    with pytest.raises(ValueError, match="new directory"):
        release_tools.safe_new_output(root, used)


def test_version_metadata_has_bounded_windows_numbers(release_tools):
    assert release_tools.numeric_version("0.2.0.2") == (0, 2, 0, 2)
    for invalid in ("1.0", "1.0.0.65536", "1.0.0.1\n", "0.2.0;anything"):
        with pytest.raises(ValueError):
            release_tools.numeric_version(invalid)
    resource = release_tools.version_resource("0.4.0.0", filename="Speculate.exe", description="Speculate creative studio")
    assert "StringStruct('ProductName', 'Speculate')" in resource
    assert "StringStruct('OriginalFilename', 'Speculate.exe')" in resource


def test_desktop_copy_excludes_dependencies_and_test_output(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(PACKAGING))
    spec = importlib.util.spec_from_file_location("release_builder_copy_test", PACKAGING / "build_candidate.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    source = tmp_path / "desktop"
    for name in ("package.json", "src/main.tsx", "node_modules/x/index.js", "dist/index.html", "dist-electron/main.cjs",
                 "release/Speculate.exe", "test-results/trace.zip", "playwright-report/index.html", "tests/unit/a.test.ts"):
        file = source / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("invented")
    monkeypatch.setattr(module, "DESKTOP", source)
    target = tmp_path / "copy"
    module.copy_desktop(target)
    copied = sorted(p.relative_to(target).as_posix() for p in target.rglob("*") if p.is_file())
    assert copied == ["package.json", "src/main.tsx"]
