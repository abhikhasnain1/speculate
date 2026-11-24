"""The reviewed desktop document must describe the running candidate routes."""
import json
from pathlib import Path

from wisp_slice.api_contract import export_contract


def test_committed_api_matches_current_routes_without_opening_default_data(tmp_path, monkeypatch):
    root = tmp_path / "unopened-default"
    monkeypatch.setenv("WISP_RAPID_SLICE_DATA_DIR", str(root))
    expected = json.loads((Path(__file__).resolve().parents[4] / "contracts" / "openapi.json").read_text(encoding="utf-8"))
    assert export_contract() == expected, "Regenerate contracts/openapi.json with python -m wisp_slice.api_contract"
    assert not root.exists()


def test_bootstrap_schema_does_not_accept_or_expose_credentials():
    contract = export_contract()
    properties = contract["components"]["schemas"]["CompatibleInitialize"]["properties"]
    assert "token" not in properties
    assert set(properties) == {"frontend_version", "engine_version", "protocol_version", "build_id", "schema_versions", "instance_nonce", "client_request_id"}
    assert contract["security"] == [{"LaunchBearer": []}]
