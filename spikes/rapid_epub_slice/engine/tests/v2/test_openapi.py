"""Every /v2 route is in the OpenAPI document with typed request and response models."""
import json

from fastapi.routing import APIRoute

from wisp_slice.v2 import dump_openapi
from wisp_slice.v2.openapi import v2_schema_names


def _v2_routes(app):
    return [r for r in app.routes if isinstance(r, APIRoute) and r.path.startswith("/v2/") and r.path != "/v2/openapi.json"]


def test_every_v2_route_is_in_the_schema(client):
    schema = client.app.openapi_v2()
    routes = _v2_routes(client.app)
    assert len(routes) >= 60
    documented = {(p, verb.upper()) for p, item in schema["paths"].items() for verb in item}
    for route in routes:
        assert route.include_in_schema, route.path
        for verb in route.methods:
            assert (route.path_format, verb) in documented, (route.path, verb)
    assert len(documented) == sum(len(r.methods) for r in routes)


def test_operations_are_typed(client):
    schema = client.app.openapi_v2()
    seen_ids = set()
    for path, item in schema["paths"].items():
        for verb, op in item.items():
            assert op["operationId"].startswith("v2_") and op["operationId"] not in seen_ids
            seen_ids.add(op["operationId"])
            ok = [code for code in op["responses"] if code.startswith("2")]
            assert ok, (path, verb)
            content = op["responses"][ok[0]].get("content", {})
            if path.endswith("/assets/{asset_id}"):
                assert "image/png" in content
            else:
                assert "$ref" in content["application/json"]["schema"], (path, verb)
            if verb in ("post", "patch", "put") and "requestBody" in op:
                body = op["requestBody"]["content"]["application/json"]["schema"]
                assert "$ref" in json.dumps(body), (path, verb)
            assert "$ref" in op["responses"]["422"]["content"]["application/json"]["schema"]
    # every body-taking route has a typed request body (a few POSTs take no body at all)
    assert "requestBody" in schema["paths"]["/v2/variants/{variant_id}/cycle"]["post"]


def test_v1_contract_is_unchanged_and_names_do_not_collide(client):
    v1 = client.app.openapi()
    assert not [p for p in v1["paths"] if p.startswith("/v2/")]
    assert not (v2_schema_names() & set(v1["components"]["schemas"]))


def test_wire_format_is_not_filtered_by_models(client, files):
    """Response models only describe; fields that are not declared still reach the client."""
    r = client.post("/v2/sources/import", json={"paths": [str(files["sea"])]})
    assert r.status_code == 201
    assert "already_imported" in r.json()["sources"][0]
    assert client.get("/v2/trash").json() == {"items": []}


def test_dump_openapi_cli_writes_the_document(tmp_path):
    out = tmp_path / "v2.json"
    assert dump_openapi.main([str(out)]) == 0
    doc = json.loads(out.read_text(encoding="utf-8"))
    assert doc["openapi"].startswith("3.")
    assert all(p.startswith("/v2/") for p in doc["paths"])
    assert "/v2/variants/{variant_id}/cycle" in doc["paths"]
    assert doc["security"] == [{"LaunchBearer": []}]
    assert "CycleIn" in doc["components"]["schemas"]
    assert not any(name in doc["components"]["schemas"] for name in ("ProbeRequest", "TrashRequest"))


def test_openapi_endpoint_serves_the_v2_document(client):
    doc = client.get("/v2/openapi.json").json()
    assert "/v2/sources" in doc["paths"]


def test_theme_fields_are_enums(client):
    from wisp_slice.v2.compose import MARK_THEMES, PASSAGE_THEMES
    schemas = client.app.openapi_v2()["components"]["schemas"]
    assert schemas["Variant"]["properties"]["mark_theme"]["enum"] == list(MARK_THEMES)
    assert schemas["Variant"]["properties"]["passage_theme"]["enum"] == list(PASSAGE_THEMES)
    for name in ("PatchVariantIn",):
        for field, values in (("mark_theme", MARK_THEMES), ("passage_theme", PASSAGE_THEMES)):
            prop = json.dumps(schemas[name]["properties"][field])
            assert all(v in prop for v in values), (name, field)
    assert "/v2/zines/{zine_id}/preview" not in client.app.openapi_v2()["paths"]
    assert any(p["name"] == "revision" for p in client.app.openapi_v2()["paths"]["/v2/variants/{variant_id}"]["get"]["parameters"])
