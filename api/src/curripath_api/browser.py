"""Run the CurriPath API inside a web page (Pyodide) instead of on a server.

The web worker in ``frontend/src/curripath/engine`` loads this package unchanged and calls
:func:`handle` once per request, so the site works with no CurriPath server deployed.
Nothing here runs on the real server.
"""

from __future__ import annotations

import hashlib
import hmac
import os
from typing import Any, Awaitable, Callable

import anyio.to_thread

# Accounts of the browser version live only in this browser's storage and protect nothing from the
# person using it, so a short derivation is enough (WebAssembly Python has no OpenSSL PBKDF2).
_BROWSER_ITERATIONS = 1_000


def _pbkdf2_hmac(
    hash_name: str, password: bytes, salt: bytes, iterations: int, dklen: int | None = None
) -> bytes:
    if dklen is not None:
        raise NotImplementedError("Chỉ hỗ trợ độ dài khóa mặc định.")
    prf = hmac.new(password, digestmod=hash_name)

    def step(data: bytes) -> bytes:
        mac = prf.copy()
        mac.update(data)
        return mac.digest()

    block = step(salt + b"\x00\x00\x00\x01")
    total = int.from_bytes(block, "big")
    for _ in range(min(iterations, _BROWSER_ITERATIONS) - 1):
        block = step(block)
        total ^= int.from_bytes(block, "big")
    return total.to_bytes(prf.digest_size, "big")


async def _run_inline(func: Callable[..., Any], *args: Any, **_options: Any) -> Any:
    """WebAssembly has no threads: run sync endpoints on the event loop (the worker is ours alone)."""
    return func(*args)


App = Callable[[dict[str, Any], Callable[[], Awaitable[Any]], Callable[[Any], Awaitable[None]]], Awaitable[None]]
_app: App | None = None


def start(db_path: str, data_dir: str, jwt_secret: str) -> None:
    """Create the app. Call once, after the saved database (if any) is written to ``db_path``."""
    global _app
    os.environ["CURRIPATH_JWT_SECRET"] = jwt_secret
    os.environ["CURRIPATH_DB_PATH"] = db_path
    os.environ["CURRIPATH_DATA_DIR"] = data_dir
    if not hasattr(hashlib, "pbkdf2_hmac"):
        setattr(hashlib, "pbkdf2_hmac", _pbkdf2_hmac)
    setattr(anyio.to_thread, "run_sync", _run_inline)

    from .main import app  # created on import, from the variables set above

    _app = app


async def handle(
    method: str, path: str, headers: list[tuple[str, str]], body: bytes | memoryview
) -> tuple[int, dict[str, str], bytes]:
    """Send one request through the ASGI app and collect the whole response."""
    if _app is None:
        raise RuntimeError("CurriPath chưa khởi động.")
    payload = bytes(body)  # JavaScript buffers arrive as memoryview, which the form parser rejects
    route, _, query = path.partition("?")
    status = 500
    out_headers: dict[str, str] = {}
    chunks: list[bytes] = []
    sent = False

    async def receive() -> dict[str, Any]:
        nonlocal sent
        if sent:
            return {"type": "http.disconnect"}
        sent = True
        return {"type": "http.request", "body": payload, "more_body": False}

    async def send(message: dict[str, Any]) -> None:
        nonlocal status
        if message["type"] == "http.response.start":
            status = int(message["status"])
            out_headers.update(
                (k.decode("latin-1"), v.decode("latin-1")) for k, v in message.get("headers", [])
            )
        elif message["type"] == "http.response.body":
            chunks.append(message.get("body", b""))

    from urllib.parse import unquote

    await _app(
        {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": method.upper(),
            "scheme": "http",
            "path": unquote(route),
            "raw_path": route.encode("ascii"),
            "query_string": query.encode("ascii"),
            "root_path": "",
            "headers": [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in headers],
            "client": ("browser", 0),
            "server": ("browser", 80),
        },
        receive,
        send,
    )
    return status, out_headers, b"".join(chunks)
