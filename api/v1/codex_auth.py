"""Local-owner provider connections. Only the OAuth callback is public."""
from ipaddress import ip_address
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, RedirectResponse

from myhernes.providers.auth import codex_session as session


def require_local(request: Request) -> None:
    try:
        host = request.client.host if request.client else ""
        if ip_address(host).is_loopback:
            return
    except ValueError:
        pass
    raise HTTPException(403, "ChatGPT plan connections require the local application.")


router = APIRouter(prefix="/v1/connections/codex", tags=["connections"], dependencies=[Depends(require_local)])


@router.get("")
def status():
    return session.connection_status()


@router.post("/start")
def start(request: Request, account: Annotated[str | None, Query(max_length=256)] = None):
    # Trust the bound port from ASGI, never the Host/Forwarded header.
    port = request.scope["server"][1]
    redirect = f"http://127.0.0.1:{port}/v1/connections/codex/callback"
    try:
        return {"url": session.authorize_url(redirect, account)}
    except session.ConnectionFailure as exc:
        raise HTTPException(400, str(exc)) from None


@router.get("/callback", response_class=HTMLResponse, include_in_schema=False)
def callback(state: str = "", code: str = "", client_id: str | None = None, error: str | None = None):
    try:
        session.finish_authorization(state, code, client_id, error)
        return RedirectResponse("http://localhost:3000/models", status_code=303,
                                headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    except session.ConnectionFailure as exc:
        message = str(exc)
        status_code = 400
    # ConnectionFailure only contains fixed app-owned messages.
    return HTMLResponse(f"<!doctype html><html lang=en><meta charset=utf-8>"
                        f"<meta name=viewport content='width=device-width, initial-scale=1'>"
                        f"<title>MyHernes Â· ChatGPT</title><main><h1>MyHernes</h1><p>{message}</p></main></html>",
                        status_code=status_code, headers={"Cache-Control": "no-store",
                        "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'"})


@router.delete("")
def disconnect():
    return {"configured": False, "revoked": session.disconnect()}
