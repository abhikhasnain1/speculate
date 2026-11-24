"""Check the pinned build closure against PyPI's published advisory records.

Only public package names/versions leave this machine. No source or user data is
sent. This complements, rather than replaces, native-library and release review.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import urllib.error
import urllib.request


def audit_pin(pin):
    name, version = pin
    url = "https://pypi.org/pypi/%s/%s/json" % (name, version)
    result = {"name": name, "version": version, "source": url}
    try:
        with urllib.request.urlopen(url, timeout=30) as response:
            data = json.load(response)
        result["status"] = "checked"
        result["advisories"] = [{key: item.get(key) for key in
                                ("id", "aliases", "summary", "fixed_in", "link", "withdrawn")}
                               for item in data.get("vulnerabilities", []) if not item.get("withdrawn")]
    except (urllib.error.URLError, TimeoutError, ValueError):
        result["status"] = "unavailable"
        result["advisories"] = []
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--constraints", type=Path, default=Path(__file__).with_name("constraints.txt"))
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    contents = args.constraints.read_bytes()
    pins = []
    for raw in contents.decode("utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        match = re.fullmatch(r"([A-Za-z0-9_.-]+)==([A-Za-z0-9_.+-]+)", line)
        if not match:
            raise ValueError("The advisory audit requires exact ordinary package pins.")
        pins.append(match.groups())
    with ThreadPoolExecutor(max_workers=6) as workers:
        results = list(workers.map(audit_pin, pins))
    findings = [item for item in results if item["advisories"]]
    unknown = [item for item in results if item["status"] != "checked"]
    report = {"format_version": 1, "checked_at": datetime.now(timezone.utc).isoformat(),
        "constraints_sha256": hashlib.sha256(contents).hexdigest(), "service": "PyPI JSON advisory records",
        "checked_packages": len(results) - len(unknown), "packages_with_advisories": len(findings),
        "unavailable_packages": len(unknown), "results": results,
        "scope_limit": "Published Python-package advisories only; absence is not proof of security and does not cover all bundled native libraries."}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: report[key] for key in ("checked_packages", "packages_with_advisories", "unavailable_packages")}))
    for item in findings:
        print(json.dumps({"name": item["name"], "version": item["version"], "advisories": item["advisories"]}))
    for item in unknown:
        print(json.dumps({"unavailable": item["name"], "version": item["version"]}))
    raise SystemExit(1 if findings else 2 if unknown else 0)


if __name__ == "__main__":
    main()
