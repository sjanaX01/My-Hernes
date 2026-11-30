"""Provider setup and live checks for the authenticated local workspace."""

from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from api.v1.codex_auth import require_local
from myhernes.providers.auth.credential_store import read_record, write_record
from myhernes.providers.base import ChatProvider
from myhernes.providers.registry import provider_registry


router = APIRouter(prefix="/v1/connections", tags=["connections"], dependencies=[Depends(require_local)])


class ConnectionSetup(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: SecretStr | None = Field(default=None, min_length=1, max_length=2048)
    endpoint: str | None = Field(default=None, max_length=2048)
    deployment: str | None = Field(default=None, max_length=128, pattern=r"^[A-Za-z0-9_.-]+$")


def _provider(provider_id: str) -> type[ChatProvider]:
    try:
        return provider_registry.get_class(provider_id)
    except ValueError:
        raise HTTPException(404, "Provider not found.") from None


def _status(provider: type[ChatProvider]) -> dict:
    record = read_record(provider.id)
    return {
        "provider_id": provider.id,
        "name": provider.name,
        "kind": provider.connection_kind,
        "configured": provider.is_configured(),
        "stored": bool(record.get("key") or record.get("endpoint")),
        "endpoint": provider.connection_endpoint(),
        "deployment": record.get("deployment"),
    }


def _endpoint(value: str, kind: str) -> str:
    try:
        parsed = urlsplit(value.strip())
        parsed.port
    except ValueError:
        raise HTTPException(422, "Enter a valid server URL.") from None
    if (not parsed.hostname or parsed.username is not None or parsed.password is not None
            or parsed.query or parsed.fragment or parsed.path.rstrip("/") not in {"", "/v1"}
            or parsed.scheme not in {"http", "https"}):
        raise HTTPException(422, "Enter a server URL with a hostname and optional port.")
    if kind == "azure" and (parsed.scheme != "https" or not parsed.hostname.endswith(
        (".openai.azure.com", ".cognitiveservices.azure.com", ".services.ai.azure.com",
         ".openai.azure.us", ".openai.azure.cn")
    ) or parsed.path.rstrip("/")):
        raise HTTPException(422, "Enter an HTTPS Azure OpenAI resource URL.")
    return f"{parsed.scheme}://{parsed.netloc}"


def _verify(provider: type[ChatProvider], key: str | None = None, endpoint: str | None = None) -> None:
    try:
        provider.test_connection(key, endpoint=endpoint)
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        if status in {400, 401, 403, 404}:
            raise HTTPException(422, f"{provider.name} rejected the credentials or connection settings.") from None
        raise HTTPException(503, f"{provider.name} could not verify the connection right now.") from None
    except httpx.HTTPError:
        raise HTTPException(503, f"{provider.name} could not be reached. Try again.") from None
    except (ValueError, KeyError):
        raise HTTPException(422, f"Check the connection settings for {provider.name}.") from None


@router.get("")
def list_connections():
    return {"providers": [_status(provider) for provider in provider_registry.get_all_providers()]}


@router.get("/{provider_id}")
def connection_status(provider_id: str):
    return _status(_provider(provider_id))


@router.put("/{provider_id}")
def connect(provider_id: str, body: ConnectionSetup):
    provider = _provider(provider_id)
    kind = provider.connection_kind
    if kind == "oauth":
        raise HTTPException(409, "Use the provider's sign-in flow.")
    key = body.key.get_secret_value().strip() if body.key else None
    if kind != "local" and (not key or not key.isascii() or not key.isprintable() or " " in key):
        raise HTTPException(422, "Enter a valid API key.")
    if kind == "azure" and not body.deployment:
        raise HTTPException(422, "Enter an Azure OpenAI deployment name.")
    endpoint = None
    if kind in {"azure", "local"}:
        endpoint = _endpoint(body.endpoint or provider.connection_endpoint() or "", kind)
    _verify(provider, key, endpoint)
    record = {}
    if kind != "local":
        record["key"] = key
    if endpoint:
        record["endpoint"] = endpoint
    if kind == "azure":
        record["deployment"] = body.deployment
    write_record(provider_id, record)
    return {"configured": True}


@router.post("/{provider_id}/test")
def test_connection(provider_id: str):
    _verify(_provider(provider_id))
    return {"connected": True}


@router.delete("/{provider_id}")
def disconnect(provider_id: str):
    provider = _provider(provider_id)
    if provider.connection_kind == "oauth":
        raise HTTPException(409, "Use the provider's sign-out flow.")
    write_record(provider_id, {})
    return _status(provider)
