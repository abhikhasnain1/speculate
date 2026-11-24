"""Build reuse must notice bundled-data changes; all bytes here are invented."""
import importlib.util
import json
from pathlib import Path
import sys

import pytest


@pytest.fixture
def builder(monkeypatch, tmp_path):
    repository = Path(__file__).resolve().parents[4]
    spec = importlib.util.spec_from_file_location(
        "wisp_candidate_builder_under_test", repository / "packaging/windows/build_candidate.py"
    )
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setattr(sys, "path", list(sys.path))
    spec.loader.exec_module(module)
    source_root = tmp_path / "invented-source"
    engine = source_root / "spikes/rapid_epub_slice/engine"
    resources = engine / "wisp_slice/resources"
    fixtures = {
        engine / "wisp_slice/main.py": b"# invented source\n",
        engine / "pyproject.toml": b"# invented project\n",
        source_root / "packaging/windows/engine_entry.py": b"# invented entry\n",
        source_root / "packaging/windows/engine.spec": b"# invented spec\n",
        resources / "fonts/DejaVuSansMono.ttf": b"invented-font-version-one",
        resources / "fonts/LICENSE_DEJAVU": b"invented-license",
        resources / "data/policy.json": b'{"invented": 1}',
        # zine fonts are engine resources (bundled verbatim by engine.spec), so they are part of the receipt
        resources / "fonts/inter/Inter-Variable.ttf": b"invented-inter",
        resources / "fonts/inter/Inter-Italic-Variable.ttf": b"invented-inter-italic",
        resources / "fonts/inter/OFL-Inter.txt": b"invented-ofl",
    }
    for path, content in fixtures.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    monkeypatch.setattr(module, "REPOSITORY", source_root)
    monkeypatch.setattr(module, "ENGINE", engine)
    monkeypatch.setattr(module.metadata, "distributions", lambda: [])
    return module, resources


@pytest.mark.parametrize("resource", ["fonts/DejaVuSansMono.ttf", "data/policy.json"])
def test_resource_change_refuses_actual_frozen_engine_reuse(builder, monkeypatch, tmp_path, resource):
    module, resources = builder
    receipt = module.engine_receipt("invented-resource-build")
    assert module.engine_receipt("invented-resource-build") == receipt
    frozen = tmp_path / "invented-frozen"
    (frozen / "_internal").mkdir(parents=True)
    (frozen / "_internal/wisp-engine-build.json").write_text(json.dumps(receipt))

    class ReuseAccepted(Exception):
        pass

    copies = []

    def stop_after_reuse_verification(source, destination, **_ignored):
        copies.append((source, destination))
        raise ReuseAccepted()

    monkeypatch.setattr(module.shutil, "copytree", stop_after_reuse_verification)

    def attempt(folder):
        monkeypatch.setattr(sys, "argv", ["build_candidate.py", "--output", str(tmp_path / folder),
            "--build-id", "invented-resource-build", "--engine-dist", str(frozen)])
        module.main()

    with pytest.raises(ReuseAccepted):
        attempt("unchanged-build")
    assert len(copies) == 1 and copies[0][0] == module.DESKTOP  # the engine reuse check passed; the build moved on to the desktop copy
    path = resources / resource
    original = path.read_bytes()
    path.write_bytes(original + b"changed")
    changed = module.engine_receipt("invented-resource-build")
    assert changed["source_sha256"] != receipt["source_sha256"]
    assert changed["environment_sha256"] == receipt["environment_sha256"]
    with pytest.raises(RuntimeError, match="reused engine does not match"):
        attempt("changed-build")
    assert len(copies) == 1  # Refusal occurs before copying or launching a build tool.
    path.write_bytes(original)
    assert module.engine_receipt("invented-resource-build") == receipt


@pytest.mark.parametrize("resource", ["fonts/DejaVuSansMono.ttf", "fonts/LICENSE_DEJAVU"])
@pytest.mark.parametrize("state", ["missing", "empty"])
def test_receipt_refuses_missing_or_empty_required_resource(builder, resource, state):
    module, resources = builder
    path = resources / resource
    if state == "missing":
        path.unlink()
    else:
        path.write_bytes(b"")
    with pytest.raises(RuntimeError, match="resource is missing or empty"):
        module.engine_receipt("invented-resource-build")


def test_receipt_refuses_missing_resource_directory(builder):
    module, resources = builder
    resources.rename(resources.with_name("resources-unavailable"))
    with pytest.raises(RuntimeError, match="resources directory is missing"):
        module.engine_receipt("invented-resource-build")


def test_receipt_refuses_linked_resources(builder, monkeypatch):
    module, resources = builder
    # Windows CI may not grant symlink creation. Simulate the filesystem's link
    # classification for an existing synthetic file, without changing real data.
    target = resources / "data/policy.json"
    original = Path.is_symlink
    monkeypatch.setattr(Path, "is_symlink", lambda path: path == target or original(path))
    with pytest.raises(RuntimeError, match="must not contain links"):
        module.engine_receipt("invented-resource-build")


def test_receipt_rejects_directory_junction_before_reading_target(builder, monkeypatch):
    module, resources = builder
    target = resources / "linked-folder"
    target.mkdir()
    original_iterator = Path.iterdir

    def guarded_iterator(path):
        if path == target:
            raise AssertionError("The builder must not traverse a linked directory.")
        return original_iterator(path)

    monkeypatch.setattr(Path, "is_junction", lambda path: path == target, raising=False)
    monkeypatch.setattr(Path, "iterdir", guarded_iterator)
    with pytest.raises(RuntimeError, match="must not contain links or junctions"):
        module.engine_receipt("invented-resource-build")


@pytest.mark.parametrize("name", ["Inter-Variable.ttf", "Inter-Italic-Variable.ttf", "OFL-Inter.txt"])
def test_zine_font_change_or_absence_is_noticed_by_the_receipt(builder, name):
    module, resources = builder
    path = resources / "fonts/inter" / name
    receipt = module.engine_receipt("invented-resource-build")
    path.write_bytes(path.read_bytes() + b"changed")
    assert module.engine_receipt("invented-resource-build")["source_sha256"] != receipt["source_sha256"]
    path.write_bytes(b"")
    with pytest.raises(RuntimeError, match="zine font is missing or empty"):
        module.engine_receipt("invented-resource-build")
