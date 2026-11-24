from pathlib import Path

from wisp_slice.runtime_entry import speculate_data_root
from wisp_slice.v2.db import default_root


def test_v2_data_root_follows_an_explicit_workspace_and_never_the_old_one(monkeypatch, tmp_path):
    monkeypatch.delenv("SPECULATE_DATA_ROOT", raising=False)
    workspace = tmp_path / "workspace"
    # an explicit workspace choice (tests, a chosen folder) gets its own sibling v2 folder, never the v1 folder itself
    assert speculate_data_root(workspace) == tmp_path / "workspace-speculate-v2"
    assert speculate_data_root(workspace) != workspace
    # no choice: engine default (%LOCALAPPDATA%/Speculate/data-v2), untouched by this helper
    assert speculate_data_root(None) is None
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "local"))
    assert default_root() == tmp_path / "local" / "Speculate" / "data-v2"
    # an explicit override always wins
    monkeypatch.setenv("SPECULATE_DATA_ROOT", str(tmp_path / "chosen"))
    assert speculate_data_root(workspace) == Path(tmp_path / "chosen")


def test_run_dir_is_exported_for_the_zine_impose_endpoint(monkeypatch, tmp_path):
    from wisp_slice.runtime_entry import export_run_dir
    monkeypatch.setenv("SPECULATE_RUN_DIR", "placeholder")  # restored by monkeypatch afterwards
    run = tmp_path / ("wisp-launch-" + "a" * 48)
    export_run_dir(run)
    import os
    assert os.environ["SPECULATE_RUN_DIR"] == str(run)
