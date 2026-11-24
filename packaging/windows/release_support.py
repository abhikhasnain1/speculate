"""Strict, dependency-free checks shared by the Windows build and its smokes (Electron package).

Checksums prove consistency, not publisher identity or redistribution permission.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat


BUILD_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,100}\Z")
SHA256 = re.compile(r"[0-9a-f]{64}\Z")
RESERVED = re.compile(r"(?i)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?\Z")
PRODUCT_NAME = "Speculate"


def sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def validate_build_id(value: str) -> str:
    if not isinstance(value, str) or not BUILD_ID.fullmatch(value):
        raise ValueError("Build ID must be a bounded filename-safe identifier.")
    return value


def numeric_version(value: str) -> tuple[int, int, int, int]:
    if not isinstance(value, str) or not re.fullmatch(r"\d+\.\d+\.\d+\.\d+", value):
        raise ValueError("Windows release version must have four numeric components.")
    result = tuple(map(int, value.split(".")))
    if any(part > 65535 for part in result):
        raise ValueError("Windows version components must be at most 65535.")
    return result


def safe_relative(value: str) -> str:
    if not isinstance(value, str) or not value or len(value) > 1000:
        raise ValueError("Invalid package path.")
    parts = value.split("/")
    if PurePosixPath(value).is_absolute() or any(
        part in ("", ".", "..") or part.endswith((".", " ")) or RESERVED.fullmatch(part)
        or any(ord(char) < 32 or char in '\\:"<>|?*' for char in part) for part in parts
    ):
        raise ValueError("Unsafe Windows package path: " + value)
    return value


def refuse_reparse_ancestors(path: Path) -> Path:
    """Check from the volume down, before resolving or enumerating any target."""
    path = path.absolute()
    for candidate in reversed((path, *path.parents)):
        try:
            info = candidate.lstat()
        except FileNotFoundError:
            continue
        if (getattr(info, "st_file_attributes", 0) & 0x400 or candidate.is_symlink()
                or getattr(candidate, "is_junction", lambda: False)()):
            raise ValueError("Paths may not contain links, junctions or other reparse points.")
    return path


def safe_new_output(source: Path, output: Path) -> Path:
    source = refuse_reparse_ancestors(source).resolve(strict=True)
    output = refuse_reparse_ancestors(output).resolve(strict=False)
    if output == source or output.is_relative_to(source):
        raise ValueError("Output must be outside the verified source package.")
    if any((parent / ".git").exists() for parent in (output, *output.parents)):
        raise ValueError("Output must remain outside Git worktrees.")
    if output.exists():
        raise ValueError("Output must be a new directory.")
    return output


def regular_files(root: Path) -> dict[str, Path]:
    """Refuse reparse points before traversing any directory."""
    root = refuse_reparse_ancestors(root)
    found, folded = {}, set()
    pending = [root]
    while pending:
        path = pending.pop()
        info = path.lstat()
        if (getattr(info, "st_file_attributes", 0) & 0x400 or path.is_symlink()
                or getattr(path, "is_junction", lambda: False)()):
            raise ValueError("Package paths may not contain links or junctions.")
        if stat.S_ISDIR(info.st_mode):
            pending.extend(path.iterdir())
        elif stat.S_ISREG(info.st_mode):
            name = safe_relative(path.relative_to(root).as_posix())
            if name.casefold() in folded:
                raise ValueError("Package contains case-colliding names.")
            found[name] = path
            folded.add(name.casefold())
        else:
            raise ValueError("Package paths must be regular files and directories.")
    return found


def verify_speculate_package(root: Path, *, executable: str = "Speculate.exe") -> dict:
    """Check an Electron package folder (win-unpacked or an extracted zip) against its speculate-build.json.

    The manifest lists the files this project adds beside the Electron runtime (engine/, licenses/, START_HERE.txt);
    electron-builder's own files (the executable, app.asar, Chromium) are not inventoried, matching what the app itself
    verifies at launch. Every listed file must exist with the stated size and hash, nothing under those folders may be
    unlisted, and no link or junction may appear anywhere.
    """
    files = regular_files(root)
    manifest_path = files.get("speculate-build.json")
    if manifest_path is None or manifest_path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError("The bounded package manifest is missing.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or manifest.get("format_version") != 1:
        raise ValueError("Unsupported package manifest.")
    validate_build_id(manifest.get("build_id"))
    entries = manifest.get("files")
    if not isinstance(entries, list) or not entries or len(entries) > 100000:
        raise ValueError("Package file inventory is invalid.")
    expected, folded = set(), set()
    for entry in entries:
        relative = safe_relative(entry.get("path") if isinstance(entry, dict) else None)
        if relative.casefold() in folded or relative == "speculate-build.json":
            raise ValueError("Package file inventory contains duplicate or recursive entries.")
        expected.add(relative)
        folded.add(relative.casefold())
        size, digest = entry.get("size"), entry.get("sha256")
        if type(size) is not int or size < 0 or not isinstance(digest, str) or not SHA256.fullmatch(digest):
            raise ValueError("Package file size or checksum is invalid.")
        path = files.get(relative)
        if path is None or path.stat().st_size != size or sha256(path) != digest:
            raise ValueError("Package file is missing or changed: " + relative)
    owned = {name for name in files if name.split("/")[0] in ("engine", "licenses") or name == "START_HERE.txt"}
    if owned != expected:
        raise ValueError("The package contains unlisted files: " + ", ".join(sorted(owned - expected)[:5]))
    engine = safe_relative(manifest.get("engine_path"))
    if executable not in files or engine not in expected:
        raise ValueError("The application executable or engine is absent from the package.")
    if "resources/notices.json" not in files or "resources/app.asar" not in files:
        raise ValueError("The application resources or licence notices are absent from the package.")
    return manifest


def version_resource(version: str, *, filename: str, description: str) -> str:
    numbers = numeric_version(version)
    # repr produces Python strings consumed by PyInstaller's version resource reader.
    strings = {"CompanyName": PRODUCT_NAME + " project", "FileDescription": description,
               "FileVersion": version, "ProductVersion": version, "ProductName": PRODUCT_NAME,
               "OriginalFilename": filename, "InternalName": Path(filename).stem}
    rows = ",\n".join("StringStruct(%r, %r)" % pair for pair in strings.items())
    return ("VSVersionInfo(ffi=FixedFileInfo(filevers=%r, prodvers=%r, mask=0x3f, "
            "flags=0x0, OS=0x40004, fileType=0x1, subtype=0x0, date=(0, 0)), "
            "kids=[StringFileInfo([StringTable('040904b0', [%s])]), "
            "VarFileInfo([VarStruct('Translation', [1033, 1200])])])\n") % (numbers, numbers, rows)


def main():
    parser = argparse.ArgumentParser(description="Verify an unpacked Speculate package (win-unpacked or an extracted zip).")
    parser.add_argument("--package", required=True, type=Path)
    options = parser.parse_args()
    result = verify_speculate_package(options.package)
    print(json.dumps({"build_id": result["build_id"], "files_verified": len(result["files"])}))


if __name__ == "__main__":
    main()
