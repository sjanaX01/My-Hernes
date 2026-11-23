"""Access controls and bounded turn admission for one local workspace."""
import hmac
import logging
import os
import secrets
import threading
import time
from collections import deque
from ipaddress import ip_address
from pathlib import Path

from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse

CALLBACK_PATHS = {
    "/v1/connections/google/callback",
    "/v1/connections/codex/callback",
}
_TOKEN_LOCK = threading.Lock()


def workspace_token() -> str:
    configured = os.environ.get("MYHERNES_API_TOKEN")
    if configured is not None:
        if len(configured) < 32 or not configured.isascii() or not configured.isprintable():
            raise RuntimeError("MYHERNES_API_TOKEN requires at least 32 printable ASCII characters")
        return configured
    directory = Path.home() / ".myhernes"
    path = directory / "api-token"
    with _TOKEN_LOCK:
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        if not path.exists():
            token = secrets.token_urlsafe(48)
            try:
                fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            except FileExistsError:
                pass
            else:
                with os.fdopen(fd, "w", encoding="ascii") as file:
                    file.write(token)
                return token
        token = path.read_text(encoding="ascii").strip()
        if len(token) < 32:
            raise RuntimeError("Invalid workspace token file")
        return token


class CallbackLogFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) == 5 and isinstance(args[2], str):
            path = args[2].partition("?")[0]
            if path in CALLBACK_PATHS:
                record.args = (*args[:2], path, *args[3:])
        return True


class TurnAdmission:
    def __init__(self, per_minute: int = 30, concurrent: int = 3):
        self.limit = per_minute
        self.concurrent = concurrent
        self.active = 0
        self.started = deque()
        self.lock = threading.Lock()

    def acquire(self) -> bool:
        with self.lock:
            now = time.monotonic()
            while self.started and self.started[0] <= now - 60:
                self.started.popleft()
            if self.active >= self.concurrent or len(self.started) >= self.limit:
                return False
            self.active += 1
            self.started.append(now)
            return True

    def release(self):
        with self.lock:
            self.active -= 1


class WorkspaceAccess:
    """ASGI middleware holds a completion slot through the final SSE frame."""
    def __init__(self, app, on_connection_change):
        self.app = app
        self.on_connection_change = on_connection_change
        self.admission = TurnAdmission()
        self.requests = TurnAdmission(per_minute=300, concurrent=24)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]
        callback = scope["method"] == "GET" and path in CALLBACK_PATHS
        if callback:
            try:
                peer = ip_address((scope.get("client") or ("",))[0])
            except ValueError:
                peer = None
            if peer is None or not peer.is_loopback:
                return await JSONResponse({"detail": "Local callback required"}, 403)(scope, receive, send)
        elif path != "/health":
            headers = dict(scope["headers"])
            token = workspace_token().encode("ascii")
            if not hmac.compare_digest(headers.get(b"authorization", b""), b"Bearer " + token):
                return await JSONResponse({"detail": "Workspace authentication required"}, 401,
                                          headers={"WWW-Authenticate": "Bearer"})(scope, receive, send)
        max_bytes = 30 * 1024 * 1024
        if scope["method"] in {"POST", "PUT", "PATCH"}:
            size = dict(scope["headers"]).get(b"content-length")
            if size is not None and (not size.isdigit() or len(size) > 10 or int(size) > max_bytes):
                return await JSONResponse({"detail": "Request body is too large"}, 413)(scope, receive, send)
        consumed = 0
        async def bounded_receive():
            nonlocal consumed
            message = await receive()
            consumed += len(message.get("body", b""))
            if consumed > max_bytes:
                raise HTTPException(413, "Request body is too large")
            return message

        change = path.startswith("/v1/connections/") and (callback or scope["method"] in {"POST", "PUT", "PATCH", "DELETE"})
        async def send_response(message):
            if change and message["type"] == "http.response.start" and 200 <= message["status"] < 400:
                self.on_connection_change()
            await send(message)

        turn = path in {"/v1/completion", "/v1/completion/stream"} and scope["method"] == "POST"
        bounded = path.startswith("/v1/")
        if bounded and not self.requests.acquire():
            return await JSONResponse({"detail": "Too many workspace requests. Try again shortly."}, 429,
                                      headers={"Retry-After": "60"})(scope, receive, send)
        try:
            if turn and not self.admission.acquire():
                return await JSONResponse({"detail": "Too many chat requests. Try again shortly."}, 429,
                                          headers={"Retry-After": "60"})(scope, receive, send)
            try:
                await self.app(scope, bounded_receive, send_response)
            finally:
                if turn:
                    self.admission.release()
        finally:
            if bounded:
                self.requests.release()
