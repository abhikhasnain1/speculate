"""Owned engine process entry point used by the Speculate desktop app."""
from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
import re
import socket
import sys
import threading
import time

from .errors import WispError
from .build_identity import verified_build_id
from .runtime import ENGINE_VERSION, PROTOCOL_VERSION, RuntimeContext, SCHEMA_VERSIONS
from .runtime_security import DataRootLock, ParentProcess, private_json, restrict_private


def default_data_root() -> Path:
    override = os.environ.get("WISP_DATA_DIR")
    if override:
        return Path(override).expanduser()
    return Path(os.environ.get("LOCALAPPDATA", str(Path.home() / ".local" / "share"))) / "Wisp" / "workspace"


def speculate_data_root(workspace_root: Path | None) -> Path | None:
    """Where the redesigned app (/v2) keeps its data.

    An explicit SPECULATE_DATA_ROOT always wins. Otherwise an explicit workspace choice (--data-root or
    WISP_DATA_DIR, as the smoke tests and a user-chosen folder do) gets a sibling "<name>-speculate-v2" folder, so a
    test or alternative profile never touches the real data; with no choice the v2 default applies
    (%LOCALAPPDATA%/Speculate/data-v2). The earlier Wisp workspace is never read or modified by /v2.
    """
    if os.environ.get("SPECULATE_DATA_ROOT"):
        return Path(os.environ["SPECULATE_DATA_ROOT"]).expanduser()
    if workspace_root is not None:
        return workspace_root.with_name(workspace_root.name + "-speculate-v2")
    return None


def export_run_dir(run_dir: Path) -> None:
    """Tell /v2 where the launcher's own files (e.g. page PDFs the desktop app prints) may be read from."""
    os.environ["SPECULATE_RUN_DIR"] = str(run_dir)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Wisp desktop engine")
    parser.add_argument("--run-dir", required=True)
    parser.add_argument("--parent-pid", type=int, required=True)
    parser.add_argument("--build-id", required=True)
    parser.add_argument("--data-root")
    options = parser.parse_args(argv)
    run_dir = Path(options.run_dir)
    if not run_dir.is_absolute() or not re.fullmatch(r"wisp-launch-[a-f0-9]{32,64}", run_dir.name):
        return 2
    # Refuse an existing launch directory rather than changing its ACL or files.
    owned_directory = False
    lock = None
    parent = None
    listener = None
    monitor_stop = threading.Event()
    finished = threading.Event()
    try:
        if not re.fullmatch(r"[A-Za-z0-9._-]{1,100}", options.build_id):
            raise WispError("invalid_build", "The build identity is invalid.")
        run_dir.mkdir(mode=0o700, parents=True, exist_ok=False)
        restrict_private(run_dir, directory=True)
        owned_directory = True
        export_run_dir(run_dir)
        build_id = verified_build_id(options.build_id)
        parent = ParentProcess(options.parent_pid)
        from .storage import CacheStore
        root = Path(options.data_root) if options.data_root else default_data_root()
        if not root.is_absolute():
            raise WispError("unsafe_data_root", "Choose an absolute local workspace folder.")
        explicit = bool(options.data_root or os.environ.get("WISP_DATA_DIR"))
        v2_root = speculate_data_root(root if explicit else None)
        if v2_root is not None:
            if not v2_root.is_absolute():
                raise WispError("unsafe_data_root", "Choose an absolute local folder for Speculate data.")
            os.environ["SPECULATE_DATA_ROOT"] = str(v2_root)
        cache = CacheStore(root)
        lock = DataRootLock(cache.root).acquire()
        context = RuntimeContext(build_id=build_id)
        listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        # Do not use SO_REUSEADDR on Windows: another process must not share it.
        if os.name == "nt":
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        listener.bind(("127.0.0.1", 0))
        listener.listen(128)
        context.port = listener.getsockname()[1]
        from .engine import WispEngine
        from .service import create_app
        import uvicorn

        app = create_app(WispEngine(store=cache), cache_store=cache, runtime=context)
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=context.port,
                                log_level="critical", log_config=None, access_log=False, timeout_keep_alive=5,
                                timeout_graceful_shutdown=8, limit_concurrency=32))
        context.shutdown = lambda: setattr(server, "should_exit", True)

        def monitor():
            stopping_at = None
            while not monitor_stop.wait(0.25):
                try:
                    parent_alive = parent.alive()
                except (OSError, WispError):
                    parent_alive = False  # Stop if ownership can no longer be verified.
                if not parent_alive or server.should_exit:
                    server.should_exit = True
                    stopping_at = stopping_at or time.monotonic()
                    # A native library or network driver can ignore cancellation.
                    # The owned worker must still stop when its parent is gone.
                    if time.monotonic() - stopping_at > 15 and not finished.is_set():
                        os._exit(0)

        thread = threading.Thread(target=monitor, name="wisp-parent-watch", daemon=True)
        thread.start()

        async def serve():
            task = asyncio.create_task(server.serve(sockets=[listener]))
            deadline = time.monotonic() + 30
            while not server.started and not task.done() and time.monotonic() < deadline:
                await asyncio.sleep(0.025)
            if server.started:
                private_json(run_dir / "handshake.json", {**context.compatibility(), "pid": os.getpid(),
                             "parent_pid": options.parent_pid, "port": context.port,
                             "token": context.token, "state": "BOOTSTRAP"})
            elif not task.done():
                server.should_exit = True
                raise WispError("engine_start_timeout", "The engine did not start in time. Close Wisp and try again.", status_code=503)
            await task

        asyncio.run(serve())
        # ThreadPoolExecutor may retain a worker through interpreter shutdown.
        # Keep the monitor alive until every non-daemon worker has actually ended.
        remaining = [t for t in threading.enumerate() if not t.daemon and t is not threading.current_thread()]
        for worker in remaining:
            worker.join(timeout=2)
        if any(worker.is_alive() for worker in remaining):
            os._exit(0)
        return 0
    except WispError as exc:
        if owned_directory:
            private_json(run_dir / "failure.json", {"code": exc.code, "message": str(exc)})
        return 3
    except Exception:
        if owned_directory:
            private_json(run_dir / "failure.json", {"code": "engine_start_failed", "message": "The local engine could not start. Reinstall the complete build or choose another workspace folder."})
        return 4
    finally:
        finished.set()
        monitor_stop.set()
        if owned_directory:
            (run_dir / "handshake.json").unlink(missing_ok=True)
        if listener:
            listener.close()
        if lock:
            lock.close()
        if parent:
            parent.close()


if __name__ == "__main__":
    sys.exit(main())
