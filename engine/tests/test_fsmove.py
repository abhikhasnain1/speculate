"""A folder Windows briefly holds (indexer, antivirus) is moved once it is let go; real failures still fail."""
from __future__ import annotations

import pytest

from wisp_slice import fsmove


def _denied(code: int = 5) -> PermissionError:
    exc = PermissionError(13, "Access is denied")
    exc.winerror = code
    return exc


@pytest.fixture
def windows(monkeypatch):
    monkeypatch.setattr(fsmove, "_WINDOWS", True)
    monkeypatch.setattr(fsmove.time, "sleep", lambda _s: None)


def test_a_briefly_held_folder_is_moved_on_a_later_try(tmp_path, monkeypatch, windows):
    src, dst = tmp_path / "stage", tmp_path / "done"
    src.mkdir()
    (src / "a.txt").write_text("x", encoding="utf-8")
    real = fsmove.os.rename
    calls = {"n": 0}

    def flaky(a, b):
        calls["n"] += 1
        if calls["n"] < 3:
            raise _denied(5 if calls["n"] == 1 else 32)
        real(a, b)

    monkeypatch.setattr(fsmove.os, "rename", flaky)
    fsmove.move_into_place(src, dst)
    assert calls["n"] == 3
    assert (dst / "a.txt").read_text(encoding="utf-8") == "x" and not src.exists()


def test_it_gives_up_with_the_original_error(tmp_path, monkeypatch, windows):
    monkeypatch.setattr(fsmove.os, "rename", lambda a, b: (_ for _ in ()).throw(_denied()))
    with pytest.raises(PermissionError):
        fsmove.move_into_place(tmp_path / "a", tmp_path / "b", wait=0.0)


def test_an_existing_destination_is_not_retried(tmp_path, monkeypatch, windows):
    src, dst = tmp_path / "stage", tmp_path / "done"
    src.mkdir()
    dst.mkdir()
    calls = {"n": 0}
    real = fsmove.os.rename

    def counted(a, b):
        calls["n"] += 1
        real(a, b)

    monkeypatch.setattr(fsmove.os, "rename", counted)
    with pytest.raises(OSError):
        fsmove.move_into_place(src, dst)
    assert calls["n"] == 1 and src.exists()


def test_replace_uses_os_replace(tmp_path, windows):
    src, dst = tmp_path / "new.txt", tmp_path / "old.txt"
    src.write_text("new", encoding="utf-8")
    dst.write_text("old", encoding="utf-8")
    fsmove.move_into_place(src, dst, replace=True)
    assert dst.read_text(encoding="utf-8") == "new"


def test_other_systems_do_not_retry(tmp_path, monkeypatch):
    monkeypatch.setattr(fsmove, "_WINDOWS", False)
    calls = {"n": 0}

    def denied(a, b):
        calls["n"] += 1
        raise _denied()

    monkeypatch.setattr(fsmove.os, "rename", denied)
    with pytest.raises(PermissionError):
        fsmove.move_into_place(tmp_path / "a", tmp_path / "b")
    assert calls["n"] == 1
