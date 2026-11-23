"""OpenAI's public, local-app Sign in with ChatGPT OAuth flow."""
import base64
import hashlib
import secrets
import time
from dataclasses import dataclass
from threading import Lock
from urllib.parse import urlencode
from uuid import uuid4

import httpx
import jwt

from .credential_store import read_record, record_lock, write_record

ISSUER = "https://auth.openai.com"
RESOURCE = "https://api.openai.com/v1"
AUTH = ISSUER + "/api/accounts/authorize"
TOKEN = ISSUER + "/api/accounts/oauth/token"
REVOKE = ISSUER + "/api/accounts/oauth/revoke"
PLAN_SCOPE = "chatgpt.tokens.use.direct"
SCOPES = "openid profile email offline_access resource.invoke " + PLAN_SCOPE
DYNAMIC = "dynamic_agent_client"
STORE = "codex"
KEYS = jwt.PyJWKClient(ISSUER + "/.well-known/jwks.json", timeout=8)


class ConnectionFailure(ValueError):
    """Only use public, actionable messages in this exception."""


@dataclass(frozen=True)
class Attempt:
    client_id: str
    subject: str | None
    generation: int
    nonce: str
    verifier: str
    redirect: str
    expires: float


_attempts: dict[str, Attempt] = {}
_attempt_lock = Lock()


def connection_status() -> dict:
    record = read_record(STORE)
    accounts = record.get("accounts", {})
    active = record.get("active")
    current = accounts.get(active, {})
    return {
        "configured": bool(current.get("access_token")),
        "account": current.get("label"),
        "accounts": [{"id": k, "label": v["label"], "active": k == active} for k, v in accounts.items()],
    }


def authorize_url(redirect: str, selection: str | None = None) -> str:
    with record_lock(STORE):
        record = read_record(STORE)
        if not record.get("host"):
            record["host"] = uuid4().urn
            write_record(STORE, record)
        accounts = record.get("accounts", {})
        client_id = (None if selection == "new" else selection or record.get("active")) or DYNAMIC
        if client_id != DYNAMIC and client_id not in accounts:
            raise ConnectionFailure("Choose a saved ChatGPT account or add a new one.")
        subject = accounts.get(client_id, {}).get("subject")
        host = record["host"]
        generation = record.get("generation", 0)
    state = secrets.token_urlsafe(32)
    attempt = Attempt(client_id, subject, generation, secrets.token_urlsafe(32), secrets.token_urlsafe(48),
                      redirect, time.monotonic() + 600)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(attempt.verifier.encode()).digest()).decode().rstrip("=")
    with _attempt_lock:
        for key in [k for k, v in _attempts.items() if v.expires <= time.monotonic()]:
            del _attempts[key]
        if len(_attempts) >= 12:
            raise ConnectionFailure("A sign-in is already in progress. Finish it or try again in ten minutes.")
        _attempts[state] = attempt
    params = {"client_id": client_id, "ext_agent_host_id": host, "response_type": "code",
              "redirect_uri": redirect, "scope": SCOPES, "resource": RESOURCE, "state": state,
              "nonce": attempt.nonce, "code_challenge_method": "S256", "code_challenge": challenge}
    if client_id == DYNAMIC:
        params["agent_name_hint"] = "MyHernes"
    return AUTH + "?" + urlencode(params)


def _token_request(data: dict) -> dict:
    try:
        response = httpx.post(TOKEN, data={**data, "resource": RESOURCE}, timeout=10)
        if response.status_code == 400 and response.json().get("error") == "invalid_grant":
            raise ExpiredGrant("Sign in to ChatGPT again to reconnect this account.")
        response.raise_for_status()
        body = response.json()
        if not isinstance(body, dict):
            raise ValueError
        return body
    except ExpiredGrant:
        raise
    except (httpx.HTTPError, ValueError, TypeError, AttributeError):
        raise ConnectionFailure("OpenAI could not complete authorization. Try again.") from None


class ExpiredGrant(ConnectionFailure):
    pass


def _validated_identity(raw: str, client_id: str, nonce: str) -> dict:
    try:
        key = KEYS.get_signing_key_from_jwt(raw)
        claims = jwt.decode(raw, key.key, algorithms=["RS256"], audience=client_id, issuer=ISSUER,
                            options={"require": ["exp", "iat", "sub", "nonce"], "strict_aud": True})
        if not isinstance(claims.get("nonce"), str) or not secrets.compare_digest(claims["nonce"], nonce):
            raise ValueError
        return claims
    except (jwt.PyJWTError, ValueError, TypeError):
        raise ConnectionFailure("OpenAI identity verification failed. Start a new sign-in.") from None


def _credential_values(payload: dict, previous_scope: str = "") -> dict:
    scope = payload.get("scope", previous_scope)
    if not isinstance(scope, str) or not {PLAN_SCOPE, "resource.invoke"}.issubset(scope.split()):
        raise ConnectionFailure("ChatGPT plan access was not granted. Review the permissions in ChatGPT.")
    try:
        if not all(isinstance(payload.get(key), str) and payload[key] for key in ("access_token", "refresh_token")):
            raise ValueError
        if str(payload.get("token_type", "")).lower() != "bearer":
            raise ValueError
        expires = int(payload["expires_in"])
        if expires <= 0:
            raise ValueError
        return {"access_token": payload["access_token"], "refresh_token": payload["refresh_token"],
                "expires_at": time.time() + expires, "scope": scope}
    except (KeyError, TypeError, ValueError, OverflowError):
        raise ConnectionFailure("OpenAI returned incomplete credentials. Sign in again.") from None


def finish_authorization(state: str, code: str, client_id: str | None, error: str | None) -> None:
    with _attempt_lock:
        attempt = _attempts.pop(state, None)
    if attempt is None or attempt.expires <= time.monotonic():
        raise ConnectionFailure("This sign-in expired or was already used. Start again in MyHernes.")
    if error or not code:
        raise ConnectionFailure("ChatGPT sign-in was not completed.")
    client_id = client_id or attempt.client_id
    if (client_id == DYNAMIC or not client_id or len(client_id) > 256
            or (attempt.client_id != DYNAMIC and client_id != attempt.client_id)):
        raise ConnectionFailure("The ChatGPT registration changed. Start sign-in again.")
    payload = _token_request({"grant_type": "authorization_code", "code": code, "client_id": client_id,
                              "code_verifier": attempt.verifier, "redirect_uri": attempt.redirect})
    identity = _validated_identity(payload.get("id_token", ""), client_id, attempt.nonce)
    incoming = _credential_values(payload)
    with record_lock(STORE):
        record = read_record(STORE)
        if record.get("generation", 0) != attempt.generation:
            raise ConnectionFailure("This sign-in was cancelled. Start again in MyHernes.")
        accounts = record.setdefault("accounts", {})
        previous = accounts.get(client_id, {})
        if any(sub and sub != identity["sub"] for sub in (attempt.subject, previous.get("subject"))):
            raise ConnectionFailure("The selected ChatGPT account did not match the signed-in account.")
        label = identity.get("email") if identity.get("email_verified") is True else None
        accounts[client_id] = {**incoming, "subject": identity["sub"], "id_token": payload["id_token"],
                               "label": label or "ChatGPT account " + client_id[-6:]}
        record["active"] = client_id
        write_record(STORE, record)


def _clear_tokens(account: dict) -> None:
    for key in ("access_token", "refresh_token", "expires_at", "scope", "id_token"):
        account.pop(key, None)


def access_token() -> str:
    with record_lock(STORE):
        record = read_record(STORE)
        client_id = record.get("active")
        account = record.get("accounts", {}).get(client_id, {})
        if not account.get("access_token"):
            raise ConnectionFailure("Connect ChatGPT in provider settings first.")
        if account["expires_at"] <= time.time() + 60:
            try:
                payload = _token_request({"grant_type": "refresh_token", "client_id": client_id,
                                          "refresh_token": account["refresh_token"]})
                credentials = _credential_values(payload, account["scope"])
            except ExpiredGrant:
                _clear_tokens(account)
                write_record(STORE, record)
                raise
            account.update(credentials)
            write_record(STORE, record)
        return account["access_token"]


def disconnect() -> bool:
    with _attempt_lock:
        _attempts.clear()
    with record_lock(STORE):
        record = read_record(STORE)
        client_id = record.get("active")
        account = record.get("accounts", {}).get(client_id, {})
        revoked = True
        if account.get("refresh_token"):
            try:
                response = httpx.post(REVOKE, data={"token": account["refresh_token"], "client_id": client_id,
                                                    "token_type_hint": "refresh_token"}, timeout=8)
                revoked = response.status_code == 200
            except httpx.HTTPError:
                revoked = False
        _clear_tokens(account)
        if record:
            record["generation"] = record.get("generation", 0) + 1
            write_record(STORE, record)
        return revoked
