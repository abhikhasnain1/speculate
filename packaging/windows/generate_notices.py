"""Generate resources/notices.json: the licence notices the About screen shows and the package carries.

Sources: the npm packages that ship (desktop/scripts/npm-notices.mjs, built on license-checker-rseidelsohn), the Python
distributions in the engine's build environment, and the bundled fonts, runtimes and attributions. Texts are
de-duplicated by hash; components refer to them by id.

Format (format_version 1), also read by Settings -> About in the app (packaged path: <install>/resources/notices.json):
    {"format_version": 1, "product": "Speculate", "build_id": str, "generated_at": ISO-8601 UTC,
     "components": [{"name", "version", "license", "ecosystem": "npm"|"python"|"bundled", "url", "text_id"|null}],
     "texts": {"<text_id>": "<licence text>"}}
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from importlib import metadata
from pathlib import Path
import subprocess

FORMAT_VERSION = 1


class _Texts:
    def __init__(self) -> None:
        self.table: dict[str, str] = {}

    def add(self, text: str | None) -> str | None:
        text = (text or "").strip()
        if not text:
            return None
        key = hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]
        self.table[key] = text
        return key


def npm_components(desktop: Path, node: str, texts: _Texts) -> list[dict]:
    result = subprocess.run([node, "scripts/npm-notices.mjs"], cwd=desktop, capture_output=True, text=True,
                            encoding="utf-8", check=True)
    data = json.loads(result.stdout)
    return [{"name": item["name"], "version": item["version"], "license": item["license"], "ecosystem": "npm",
             "url": item.get("url", ""), "text_id": texts.add(item.get("text"))} for item in data["packages"]]


def _python_license(dist: metadata.Distribution) -> str:
    meta = dist.metadata
    value = meta.get("License-Expression") or ""
    if not value:
        classifiers = [c.rsplit("::", 1)[-1].strip() for c in (meta.get_all("Classifier") or []) if c.startswith("License ::")]
        value = " / ".join(classifiers)
    if not value:
        raw = (meta.get("License") or "").strip()
        value = raw if raw and len(raw) < 80 and "\n" not in raw else ""
    return value or "see licence text"


def python_components(distributions, texts: _Texts) -> list[dict]:
    found = []
    for dist in distributions:
        name = dist.metadata.get("Name", "unknown")
        text = ""
        for relative in dist.files or ():
            source = Path(dist.locate_file(relative))
            lowered = str(relative).lower()
            if (source.is_file() and any(word in lowered for word in ("license", "licence", "copying", "notice"))
                    and source.stat().st_size < 512 * 1024):
                text += source.read_text(encoding="utf-8", errors="replace").strip() + "\n\n"
                break
        found.append({"name": name, "version": dist.version, "license": _python_license(dist), "ecosystem": "python",
                      "url": dist.metadata.get("Home-page") or "", "text_id": texts.add(text)})
    return sorted(found, key=lambda item: item["name"].casefold())


def bundled_components(repository: Path, desktop: Path, engine_resources: Path, python_license: Path, texts: _Texts) -> list[dict]:
    fonts = desktop / "assets" / "fonts"
    entries = [
        ("Inter", "OFL-1.1", "https://github.com/rsms/inter", fonts / "OFL-Inter.txt"),
        ("Newsreader", "OFL-1.1", "https://github.com/productiontype/Newsreader", fonts / "OFL-Newsreader.txt"),
        ("Fraunces", "OFL-1.1", "https://github.com/undercasetype/Fraunces", fonts / "OFL-Fraunces.txt"),
        ("JetBrains Mono", "OFL-1.1", "https://github.com/JetBrains/JetBrainsMono", fonts / "OFL-JetBrainsMono.txt"),
        ("Archivo Black", "OFL-1.1", "https://github.com/Omnibus-Type/ArchivoBlack", fonts / "OFL-ArchivoBlack.txt"),
        ("DejaVu Sans Mono (engine print font)", "Bitstream Vera / DejaVu licence", "https://dejavu-fonts.github.io/",
         engine_resources / "fonts" / "LICENSE_DEJAVU"),
        ("Python runtime (engine)", "PSF-2.0", "https://www.python.org/", python_license),
        ("PDFium (pypdfium2_raw)", "BSD-3-Clause / Apache-2.0", "https://pdfium.googlesource.com/pdfium/",
         repository / "packaging" / "windows" / "notices" / "PYPDFIUM2_ATTRIBUTION.txt"),
        ("SPECIALIST Lexicon data (in LemmInflect)", "Terms and Conditions for Use of the SPECIALIST NLP Tools",
         "https://lhncbc.nlm.nih.gov/LSG/Projects/lexicon/current/web/index.html",
         repository / "packaging" / "windows" / "notices" / "LEMMINFLECT_SPECIALIST.txt"),
        ("OpenBLAS, LAPACK and GCC runtime (in NumPy and SciPy)",
         "BSD-3-Clause; GPL-3.0-or-later WITH GCC-exception-3.1", "https://github.com/OpenMathLib/OpenBLAS/",
         repository / "packaging" / "windows" / "notices" / "OPENBLAS_GCC_RUNTIME.txt"),
    ]
    entries[:0] = [
        ("Speculate", "GPL-3.0-or-later", "https://github.com/abhikhasnain1/speculate", repository / "NOTICE"),
        ("Speculate (code licence text)", "GPL-3.0-or-later", "https://www.gnu.org/licenses/gpl-3.0.html", repository / "LICENSE"),
        ("Speculate icons, sounds and docs", "CC-BY-4.0", "https://creativecommons.org/licenses/by/4.0/",
         repository / "LICENSES" / "CC-BY-4.0.txt"),
    ]
    components = []
    for name, licence, url, path in entries:
        if not path.is_file():
            raise RuntimeError("A bundled licence text is missing: " + str(path))
        components.append({"name": name, "version": "", "license": licence, "ecosystem": "bundled", "url": url,
                           "text_id": texts.add(path.read_text(encoding="utf-8", errors="replace"))})
    components.append({"name": "Electron and Chromium", "version": "", "license": "MIT; Chromium and third-party notices",
                       "ecosystem": "bundled", "url": "https://www.electronjs.org/",
                       "text_id": texts.add("Electron is MIT licensed. Chromium's and Electron's complete notices ship beside "
                                            "Speculate.exe as LICENSE.electron.txt and LICENSES.chromium.html.")})
    return components


def build_notices(*, build_id: str, repository: Path, desktop: Path, node: str, distributions, engine_resources: Path,
                  python_license: Path) -> dict:
    texts = _Texts()
    components = (npm_components(desktop, node, texts) + python_components(distributions, texts)
                  + bundled_components(repository, desktop, engine_resources, python_license, texts))
    return {"format_version": FORMAT_VERSION, "product": "Speculate", "build_id": build_id,
            "generated_at": datetime.now(timezone.utc).isoformat(), "components": components, "texts": texts.table}


def validate_notices(data: dict) -> None:
    assert data["format_version"] == FORMAT_VERSION and data["components"], "empty notices"
    for component in data["components"]:
        assert component["text_id"] is None or component["text_id"] in data["texts"], component["name"]
    ecosystems = {component["ecosystem"] for component in data["components"]}
    assert ecosystems == {"npm", "python", "bundled"}, ecosystems
