"""Splitting the combined OpenAPI document: /v2 for the desktop client, v1 for the committed contract."""
from __future__ import annotations

import json
from copy import deepcopy
from typing import Any

V2_PREFIX = "/v2"


def _refs(node: Any, found: set[str]) -> None:
    if isinstance(node, dict):
        ref = node.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/components/schemas/"):
            found.add(ref.rsplit("/", 1)[1])
        for value in node.values():
            _refs(value, found)
    elif isinstance(node, list):
        for value in node:
            _refs(value, found)


def _reachable(paths: dict, schemas: dict) -> set[str]:
    found: set[str] = set()
    _refs(paths, found)
    todo = list(found)
    while todo:
        name = todo.pop()
        inner: set[str] = set()
        _refs(schemas.get(name, {}), inner)
        for item in inner - found:
            found.add(item)
            todo.append(item)
    return found


# The modules whose models are /v2 only (a package that keeps its models in a module of its own lists it here).
SCHEMA_MODULES = ("schemas", "schemas_themes", "schemas_steering")


def v2_schema_names() -> set[str]:
    from importlib import import_module
    from pydantic import BaseModel
    names = set()
    for module_name in SCHEMA_MODULES:
        module = import_module(f"{__package__}.{module_name}")
        for obj in vars(module).values():
            if isinstance(obj, type) and issubclass(obj, BaseModel) and obj.__module__ == module.__name__:
                names.add(obj.__name__)
    return names


def without_v2(contract: dict) -> dict:
    """The document minus every /v2 path and the component schemas that only /v2 introduced."""
    out = deepcopy(contract)
    out["paths"] = {p: v for p, v in out["paths"].items() if not p.startswith(V2_PREFIX + "/")}
    schemas = out.get("components", {}).get("schemas", {})
    owned = v2_schema_names()
    for name in list(schemas):
        if name in owned or name.rsplit("-", 1)[0] in owned:
            del schemas[name]
    return out


def only_v2(contract: dict) -> dict:
    out = deepcopy(contract)
    out["paths"] = {p: v for p, v in out["paths"].items() if p.startswith(V2_PREFIX + "/")}
    schemas = out.get("components", {}).get("schemas", {})
    keep = _reachable(out["paths"], schemas)
    out["components"] = {"schemas": {k: v for k, v in schemas.items() if k in keep}}
    out["info"] = {"title": "Speculate engine /v2", "version": "2",
                   "description": "Private authenticated loopback API. Every route needs the launch Bearer token."}
    out["security"] = [{"LaunchBearer": []}]
    out["components"]["securitySchemes"] = {"LaunchBearer": {"type": "http", "scheme": "bearer"}}
    return out


def build_full_schema() -> dict:
    """Builds the app (no Ollama, no server, no data folder) and returns app.openapi()."""
    from ..runtime import RuntimeContext
    from ..service import create_app
    app = create_app(runtime=RuntimeContext(build_id="openapi-dump"))
    return getattr(app, "openapi_full", app.openapi)()


def dump(path: str | None = None, *, everything: bool = False) -> dict:
    full = build_full_schema()
    schema = full if everything else only_v2(full)
    if path:
        with open(path, "w", encoding="utf-8", newline="\n") as stream:
            json.dump(schema, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
    return schema
