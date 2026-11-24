"""Export the desktop candidate's reviewable API document without opening data."""
from __future__ import annotations

import argparse
from copy import deepcopy
import json
from pathlib import Path

from .runtime import ENGINE_VERSION, RuntimeContext
from .service import create_app


def export_contract() -> dict:
    app = create_app(runtime=RuntimeContext(build_id="contract-generation"))
    contract = app.openapi()
    contract["info"] = {"title": "Wisp desktop candidate engine", "version": ENGINE_VERSION,
                        "description": "Private authenticated loopback service. Domain operations require successful compatibility initialization. Source-mode development is not the production security boundary."}
    contract["security"] = [{"LaunchBearer": []}]
    components = contract.setdefault("components", {})
    components.setdefault("securitySchemes", {})["LaunchBearer"] = {"type": "http", "scheme": "bearer", "description": "Random credential scoped to one private desktop launch; never persistent or logged."}
    handshake = json.loads((Path(__file__).resolve().parents[2] / "contracts" / "desktop-launch.schema.json").read_text(encoding="utf-8"))
    initialization = deepcopy(handshake)
    for key in ("$id", "$schema"):
        initialization.pop(key, None)
    initialization["title"] = "CompatibleInitialize"
    for key in ("token", "pid", "parent_pid", "port", "state"):
        initialization["properties"].pop(key)
        initialization["required"].remove(key)
    initialization["properties"]["client_request_id"] = {"type": "string", "minLength": 1, "maxLength": 120}
    initialization["required"].append("client_request_id")
    components.setdefault("schemas", {})["CompatibleInitialize"] = initialization
    contract["paths"]["/v1/bootstrap/initialize"]["post"]["requestBody"] = {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/CompatibleInitialize"}}}}
    for item in contract["paths"].values():
        for operation in item.values():
            if not isinstance(operation, dict) or "responses" not in operation:
                continue
            for status, description in {"401": "Invalid or missing launch credential", "403": "Host or browser origin rejected", "413": "Actual request body exceeds 16 MiB", "503": "Engine is not initialized or is stopping"}.items():
                operation["responses"].setdefault(status, {"description": description})
    return contract


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    options = parser.parse_args()
    options.output.write_text(json.dumps(export_contract(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
