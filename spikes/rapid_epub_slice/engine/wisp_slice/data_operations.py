"""Coordinate coherent maintenance with concurrent domain work in one engine.

The process-level data-root lock is separate. Ordinary operations may coexist;
maintenance fails promptly until all operations have finished, then excludes new
ones for the duration of a consistent multi-store snapshot.
"""
from __future__ import annotations

from contextlib import contextmanager
from functools import wraps
import inspect
import threading

from .errors import WispError


class DataOperationGate:
    def __init__(self) -> None:
        self._condition = threading.Condition(threading.RLock())
        self._active = 0
        self._maintenance = False

    @contextmanager
    def operation(self):
        with self._condition:
            if self._maintenance:
                raise WispError("workspace_maintenance", "A workspace backup is in progress. Try again when it finishes.", status_code=409)
            self._active += 1
        try:
            yield
        finally:
            with self._condition:
                self._active -= 1
                self._condition.notify_all()

    @contextmanager
    def maintenance(self):
        with self._condition:
            if self._maintenance or self._active:
                raise WispError("workspace_busy", "Wait for current processing and saves to finish, then try the backup again.", status_code=409)
            self._maintenance = True
        try:
            yield
        finally:
            with self._condition:
                self._maintenance = False
                self._condition.notify_all()

    def status(self) -> dict:
        with self._condition:
            return {"active_operations": self._active, "maintenance": self._maintenance}


def maintenance_route(function):
    """Mark a maintenance endpoint as owning its exclusive gate itself."""
    function._wisp_maintenance = True
    return function


def read_only_route(function):
    """Exempt a proven read-only handler so health/job polling can continue.

    Its complete path, including lazy initialization and cache fallback, must
    perform no canonical writes. This is not a blanket exemption for HTTP GET.
    """
    function._wisp_maintenance = True
    return function


def guard_domain_routes(app) -> None:
    """Wrap handlers, not async middleware: locks remain on the executing thread."""
    from fastapi.routing import APIRoute

    gate = app.state.data_operation_gate
    for route in app.routes:
        if not isinstance(route, APIRoute) or route.path in ("/health", "/v1/health", "/v1/capabilities", "/v1/shutdown", "/v1/bootstrap/initialize"):
            continue
        function = route.dependant.call
        if getattr(function, "_wisp_maintenance", False) or getattr(function, "_wisp_guarded", False):
            continue
        if inspect.iscoroutinefunction(function):
            def bind_async(original):
                @wraps(original)
                async def guarded(**kwargs):
                    with gate.operation():
                        return await original(**kwargs)
                return guarded
            guarded = bind_async(function)
        else:
            def bind_sync(original):
                @wraps(original)
                def guarded(**kwargs):
                    with gate.operation():
                        return original(**kwargs)
                return guarded
            guarded = bind_sync(function)
        guarded._wisp_guarded = True
        route.dependant.call = guarded
