"""Versioned, authenticated bootstrap for the private desktop candidate."""
from __future__ import annotations

from dataclasses import dataclass, field
from contextlib import closing
import hmac
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
import threading
from typing import Callable

from fastapi import Request
from fastapi.responses import JSONResponse

from .errors import WispError
from .workspace_preflight import validate_table_shapes

ENGINE_VERSION = "0.2.0-candidate.1"
PROTOCOL_VERSION = "1.0"
SCHEMA_VERSIONS = {"workspace": 3, "library": 2, "retrievals": 1, "candidate": 1}
MAX_REQUEST_BYTES = 16 * 1024 * 1024
BOOTSTRAP_PATHS = {"/health", "/v1/health", "/v1/capabilities", "/v1/bootstrap/initialize", "/v1/shutdown"}


def workspace_identity(root: Path) -> str:
    return "workspace-" + hashlib.sha256(os.path.normcase(str(root.resolve())).encode("utf-8")).hexdigest()


def preflight_schemas(root: Path) -> None:
    """Reject unknown/corrupt stores read-only before opening any store to write."""
    for name, supported in SCHEMA_VERSIONS.items():
        path = root / (name + ".sqlite3")
        if not path.exists():
            continue
        if path.is_symlink() or not path.is_file():
            raise WispError("workspace_schema_unsupported", "A workspace store has an unsafe location and was left unchanged.", status_code=409)
        try:
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as connection:
                if connection.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                    raise ValueError("integrity")
                version = connection.execute("PRAGMA user_version").fetchone()[0]
                tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
                if version < 0 or version > supported:
                    raise ValueError("version")
                validate_table_shapes(connection, name, version, tables)
        except (sqlite3.Error, OSError, ValueError) as exc:
            raise WispError("workspace_schema_unsupported", "This workspace needs a compatible engine or a verified backup. Its stores were left unchanged.", status_code=409) from exc


@dataclass
class RuntimeContext:
    build_id: str
    frontend_version: str = ENGINE_VERSION
    token: str = field(default_factory=lambda: secrets.token_hex(32), repr=False)
    instance_nonce: str = field(default_factory=lambda: secrets.token_hex(32))
    port: int = 0
    state: str = "BOOTSTRAP"
    shutdown: Callable[[], None] = field(default=lambda: None, repr=False)
    _initialize_lock: threading.Lock = field(default_factory=threading.Lock, repr=False)
    _accepted: dict | None = field(default=None, repr=False)
    failure_code: str | None = None
    workspace_identity: str = ""

    def compatibility(self) -> dict:
        return {"instance_nonce": self.instance_nonce, "frontend_version": self.frontend_version,
                "engine_version": ENGINE_VERSION, "protocol_version": PROTOCOL_VERSION,
                "build_id": self.build_id, "schema_versions": dict(SCHEMA_VERSIONS)}

    def health(self) -> dict:
        return {**self.compatibility(), "state": self.state, "ready": self.state == "READY",
                "failure_code": self.failure_code, "workspace_identity": self.workspace_identity}

    def initialize(self, app, payload: dict) -> dict:
        expected = self.compatibility()
        if set(payload) != set(expected) | {"client_request_id"} or not isinstance(payload.get("client_request_id"), str) or not 1 <= len(payload["client_request_id"]) <= 120:
            raise WispError("bootstrap_contract_mismatch", "The launcher and engine do not agree on the startup request. Reinstall the complete build.", status_code=409)
        # JSON booleans must not compare equal to integer schema versions.
        for key, value in expected.items():
            if json.dumps(payload.get(key), sort_keys=True) != json.dumps(value, sort_keys=True):
                raise WispError("bootstrap_incompatible", "The launcher and engine versions do not match. Reinstall the complete build.", status_code=409)
        with self._initialize_lock:
            if self._accepted is not None:
                if self._accepted == payload and self.state == "READY":
                    return self.health()
                raise WispError("bootstrap_already_initialized", "This engine already accepted a different startup request.", status_code=409)
            if self.state != "BOOTSTRAP":
                raise WispError("bootstrap_unavailable", "Restart Wisp after resolving the startup problem.", status_code=409)
            self.state = "INITIALIZING"
            try:
                preflight_schemas(app.state.cache_store.root)
                app.state.workspace_store._ensure_schema()
                with app.state.library_store._connection():
                    pass
                with app.state.retrieval_history._connection():
                    pass
                from .candidate_service import initialize_candidate
                initialize_candidate(app)
                self._accepted = dict(payload)
                self.state = "READY"
            except WispError as exc:
                self.state = "FAILED"
                self.failure_code = exc.code
                raise
            except Exception as exc:
                self.state = "FAILED"
                self.failure_code = "initialization_failed"
                raise WispError("initialization_failed", "The workspace could not be opened. Restart Wisp or restore a verified backup into a new folder.", status_code=503) from exc
        return self.health()


class RuntimeGuard:
    """Authenticate and bound actual body bytes before entering domain handlers."""
    def __init__(self, app, context: RuntimeContext):
        self.app = app
        self.context = context

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def reject(status: int, code: str, message: str):
            await JSONResponse({"detail": {"code": code, "message": message}}, status_code=status)(scope, receive, send)

        headers = {}
        for key, value in scope.get("headers", []):
            headers.setdefault(key.lower(), []).append(value)
        hosts = headers.get(b"host", [])
        allowed_hosts = {b"127.0.0.1", b"localhost", f"127.0.0.1:{self.context.port}".encode(), f"localhost:{self.context.port}".encode()}
        if len(hosts) != 1 or hosts[0].lower() not in allowed_hosts:
            return await reject(403, "invalid_host", "Only this computer's engine address is accepted.")
        if b"origin" in headers:
            return await reject(403, "browser_origin_rejected", "Browser requests are not accepted by the desktop engine.")
        auth = headers.get(b"authorization", [])
        expected = ("Bearer " + self.context.token).encode()
        if len(auth) != 1 or not hmac.compare_digest(auth[0], expected):
            return await reject(401, "authentication_required", "This request does not belong to the current Wisp launch.")
        if scope["path"] not in BOOTSTRAP_PATHS and self.context.state != "READY":
            return await reject(503, "engine_not_ready", "Wait for the workspace to finish opening.")
        if scope["method"] in ("POST", "PUT", "PATCH"):
            types = headers.get(b"content-type", [])
            if len(types) != 1 or types[0].split(b";", 1)[0].strip().lower() != b"application/json":
                return await reject(415, "json_required", "Send this request as JSON.")
        lengths = headers.get(b"content-length", [])
        if lengths:
            try:
                if len(lengths) != 1 or int(lengths[0]) < 0 or int(lengths[0]) > MAX_REQUEST_BYTES:
                    raise ValueError()
            except ValueError:
                return await reject(413, "request_too_large", "This request is larger than the local engine can accept.")
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body.extend(message.get("body", b""))
            if len(body) > MAX_REQUEST_BYTES:
                return await reject(413, "request_too_large", "This request is larger than the local engine can accept.")
            if not message.get("more_body", False):
                break
        delivered = False

        async def bounded_receive():
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, bounded_receive, send)


def register_runtime(app, context: RuntimeContext) -> None:
    context.workspace_identity = workspace_identity(app.state.cache_store.root)
    app.state.runtime = context

    @app.get("/v1/health")
    def runtime_health():
        return context.health()

    @app.get("/v1/capabilities")
    def capabilities():
        return {**context.health(), "limits": {"request_bytes": MAX_REQUEST_BYTES},
                "features": ["draft_recovery", "wordbanks", "verified_backup", "frozen_publications", "research"],
                "model_service": "ollama", "model_installation": "external"}

    @app.post("/v1/bootstrap/initialize")
    def initialize(payload: dict):
        return context.initialize(app, payload)

    @app.post("/v1/shutdown")
    def shutdown(payload: dict):
        if payload != {"instance_nonce": context.instance_nonce}:
            raise WispError("instance_mismatch", "This shutdown request belongs to another launch.", status_code=409)
        context.state = "STOPPING"
        context.shutdown()
        return {"state": "STOPPING"}

    app.add_middleware(RuntimeGuard, context=context)
