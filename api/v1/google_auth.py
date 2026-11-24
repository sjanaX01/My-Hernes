"""Local workspace connection setup. OAuth callbacks consume short-lived PKCE state."""
import base64
import hashlib
import re
import secrets
import time
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field, SecretStr, field_validator

from myhernes.providers.auth.credential_store import read_record, write_record
from myhernes.providers.auth.google_cloud import lock, settings, SCOPE, TOKEN_URL
from myhernes.providers.anthropic import AnthropicProvider

router = APIRouter(prefix="/v1/connections")
CALLBACK = "http://127.0.0.1:8000/v1/connections/google/callback"
pending: dict[str, tuple[float, str]] = {}


class GoogleSetup(BaseModel):
    client_id: str = Field(max_length=256, pattern=r"^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$")
    client_secret: SecretStr = Field(min_length=1, max_length=2048)
    project: str = Field(max_length=128, pattern=r"^[a-z][a-z0-9-]+$")
    location: str = Field(default="global", max_length=64, pattern=r"^[a-z0-9-]+$")
    models: list[str] = Field(min_length=1, max_length=32)

    @field_validator("models")
    @classmethod
    def validate_models(cls, values):
        if any(not re.fullmatch(r"gemini-[\w.-]{1,90}", value, flags=re.ASCII) for value in values):
            raise ValueError("Enter Gemini publisher model IDs available in your project.")
        return list(dict.fromkeys(values))


class ClaudeKey(BaseModel):
    key: SecretStr = Field(min_length=12, max_length=2048)


@router.get("/google")
def google_status():
    data = settings()
    return {"ready": bool(data.get("client_id")), "configured": bool(data.get("refresh_token"))}


@router.put("/google/setup")
def setup_google(body: GoogleSetup):
    with lock:
        pending.clear()
        write_record("google", {**body.model_dump(exclude={"client_secret"}), "client_secret": body.client_secret.get_secret_value()})
    return google_status()


@router.post("/google/start")
def start_google():
    with lock:
        data = settings()
        if not data.get("client_id"):
            raise HTTPException(409, "Set up a Google Cloud OAuth client first.")
        state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(64)
        now = time.monotonic()
        for key in list(pending):
            if pending[key][0] <= now:
                del pending[key]
        if len(pending) >= 8:
            raise HTTPException(429, "Finish an open sign-in or try again in five minutes.")
        pending[state] = (now + 300, verifier)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    query = urlencode(dict(client_id=data["client_id"], redirect_uri=CALLBACK, response_type="code",
                           scope=SCOPE, state=state, code_challenge=challenge, code_challenge_method="S256",
                           access_type="offline", prompt="consent"))
    return {"url": "https://accounts.google.com/o/oauth2/v2/auth?" + query}


@router.get("/google/callback")
def google_callback(request: Request, state: str = "", code: str = "", error: str = ""):
    if not request.client or request.client.host not in ("127.0.0.1", "::1"):
        raise HTTPException(403, "Use the local workspace to sign in.")
    with lock:
        attempt = pending.pop(state, None)
        if not attempt or attempt[0] < time.monotonic():
            raise HTTPException(400, "Sign-in expired. Start again from Settings.")
        if error or not code:
            raise HTTPException(400, "Google sign-in was cancelled. You can close this tab.")
        data = settings()
        try:
            response = httpx.post(TOKEN_URL, data=dict(client_id=data["client_id"],
                client_secret=data["client_secret"], code=code, redirect_uri=CALLBACK,
                grant_type="authorization_code", code_verifier=attempt[1]), timeout=12)
            response.raise_for_status()
            tokens = response.json()
            if not tokens.get("refresh_token") or SCOPE not in tokens.get("scope", "").split():
                raise ValueError("Missing authorization")
        except (httpx.HTTPError, ValueError):
            raise HTTPException(400, "Google could not complete sign-in. Retry from Settings.") from None
        write_record("google", {**data, "refresh_token": tokens["refresh_token"]})
    return RedirectResponse("http://localhost:3000/models", status_code=303, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


@router.delete("/google")
def disconnect_google():
    with lock:
        data = settings()
        token = data.pop("refresh_token", None)
        pending.clear()
        write_record("google", data)
    revoked = False
    if token:
        try:
            revoked = httpx.post("https://oauth2.googleapis.com/revoke", data={"token": token}, timeout=8).is_success
        except httpx.HTTPError:
            pass
    return {"configured": False, "revoked": revoked}


@router.put("/anthropic")
def connect_claude(body: ClaudeKey):
    key = body.key.get_secret_value().strip()
    try:
        response = httpx.get("https://api.anthropic.com/v1/models", params={"limit": 1},
                             headers={"x-api-key": key, "anthropic-version": "2023-06-01"}, timeout=12)
    except httpx.HTTPError:
        raise HTTPException(503, "Claude could not be reached. Try again.") from None
    if response.status_code in (401, 403):
        raise HTTPException(422, "Claude did not accept that API key.")
    if not response.is_success:
        raise HTTPException(503, "Claude could not verify this key right now.")
    write_record("anthropic", {"key": key})
    return {"configured": True}


@router.get("/anthropic")
def claude_status():
    return {"configured": AnthropicProvider.is_configured(), "stored": bool(read_record("anthropic").get("key"))}


@router.delete("/anthropic")
def disconnect_claude():
    write_record("anthropic", {})
    return claude_status()
