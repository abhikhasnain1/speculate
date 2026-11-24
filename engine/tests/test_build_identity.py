import json
import sys

import pytest

from wisp_slice.build_identity import verified_build_id
from wisp_slice.errors import WispError


def test_source_runtime_uses_its_explicit_development_build(monkeypatch):
    monkeypatch.setattr(sys, "frozen", False, raising=False)
    assert verified_build_id("invented-development") == "invented-development"


@pytest.mark.parametrize("receipt", [None, {}, {"format_version": 1, "build_id": "older"}, []])
def test_frozen_runtime_refuses_absent_or_incompatible_identity(monkeypatch, tmp_path, receipt):
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "_MEIPASS", str(tmp_path), raising=False)
    if receipt is not None:
        (tmp_path / "wisp-engine-build.json").write_text(json.dumps(receipt))
    with pytest.raises(WispError) as rejected:
        verified_build_id("invented-current")
    assert rejected.value.code == "engine_build_mismatch"


def test_frozen_runtime_cannot_adopt_launcher_supplied_new_build(monkeypatch, tmp_path):
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "_MEIPASS", str(tmp_path), raising=False)
    receipt = {"format_version": 1, "build_id": "invented-frozen", "source_sha256": "a" * 64, "environment_sha256": "b" * 64}
    (tmp_path / "wisp-engine-build.json").write_text(json.dumps(receipt))
    assert verified_build_id("invented-frozen") == "invented-frozen"
    with pytest.raises(WispError):
        verified_build_id("invented-new-package")
