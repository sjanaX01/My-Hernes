from base64 import b64decode
from binascii import Error as Base64Error
from pathlib import Path
from uuid import UUID, uuid4, uuid5, NAMESPACE_URL
import json
import logging
from datetime import datetime
from typing import Literal, Type

from langchain_core.messages import HumanMessage
import time

from contextlib import asynccontextmanager
from dataclasses import dataclass
from hashlib import sha256
from threading import Lock

from fastapi import FastAPI, HTTPException, Depends, Query
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from api.v1 import codex_auth, google_auth
from api.v1 import session_catalog
from api.v1.access import WorkspaceAccess, CallbackLogFilter, workspace_token
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from config import Settings as st
from main import (
    AGENT_PROFILE_LOCK, DuplicateAgentId, agent_from_profile, create_agent as build_agent,
    read_agent_profile, read_agent_profiles, update_agent_profile,
)
from myhernes.core.agent import AIAgent
from myhernes.utils.chat_schema import ChatMessage, SessionHistory, chat_event, chat_messages
from myhernes.providers.base import ChatProvider
from myhernes.providers.registry import provider_registry
from myhernes.utils.user_message import UserContent, build_human_message, MAX_MESSAGE_BYTES

from myhernes.session import ChatSession, load_session, session_turn_lock
from fastapi.responses import StreamingResponse
from myhernes.tools.utils.registry import registry, safe_default_registry

@asynccontextmanager
async def lifespan(app: FastAPI):
    workspace_token()
    yield


_providers_lock = Lock()
_PROVIDERS_CACHE = {"data": None, "timestamp": 0.0, "revision": 0}


def invalidate_providers():
    with _providers_lock:
        _PROVIDERS_CACHE["data"] = None
        _PROVIDERS_CACHE["revision"] += 1


app = FastAPI(lifespan=lifespan)
app.add_middleware(WorkspaceAccess, on_connection_change=invalidate_providers)
app.include_router(google_auth.router)
app.include_router(codex_auth.router)
logging.getLogger("uvicorn.access").addFilter(CallbackLogFilter())

@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    # Pydantic errors include the submitted input and sometimes a nested
    # exception. Neither belongs in a response from a credential endpoint.
    return JSONResponse({"detail": [
        {"loc": error["loc"], "type": error["type"], "msg": error["msg"]}
        for error in exc.errors()
    ]}, status_code=422)


logger = logging.getLogger(__name__)
SESSION_DIRECTORY = Path(st.sessions_dir)


class AgentAvatar(BaseModel):
    model_config = ConfigDict(extra="forbid")

    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    symbol: str = Field(max_length=24)
    image: str | None = Field(default=None, max_length=700_000)

    @field_validator("image")
    @classmethod
    def validate_raster_image(cls, value: str | None) -> str | None:
        if value is None:
            return None
        header, _, payload = value.partition(",")
        formats = {
            "data:image/png;base64": lambda image: image.startswith(b"\x89PNG\r\n\x1a\n") and image.endswith(b"IEND\xaeB`\x82"),
            "data:image/jpeg;base64": lambda image: image.startswith(b"\xff\xd8\xff") and image.endswith(b"\xff\xd9"),
            "data:image/webp;base64": lambda image: image.startswith(b"RIFF") and image[8:12] == b"WEBP"
            and int.from_bytes(image[4:8], "little") + 8 == len(image),
            "data:image/gif;base64": lambda image: image.startswith((b"GIF87a", b"GIF89a")) and image.endswith(b";"),
        }
        if header not in formats:
            raise ValueError("Avatar image must be PNG, JPEG, WebP, or GIF")
        try:
            image = b64decode(payload, validate=True)
        except (Base64Error, ValueError) as exc:
            raise ValueError("Avatar image is not valid base64") from exc
        if len(image) > 512 * 1024:
            raise ValueError("Avatar image must be at most 512 KiB")
        if len(image) < 16 or not formats[header](image):
            raise ValueError("Avatar image data does not match its format")
        return value


class AgentProfileBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=80)
    title: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=1000)
    provider: str = Field(default=st.provider, min_length=1)
    model: str = Field(default=st.model, min_length=1)
    tools: list[str] | None = None
    system_prompt: str = Field(default=st.system_prompt, max_length=16000)
    reasoning_effort: Literal["low", "medium", "high"] = st.effort
    identity: str = Field(default="", max_length=4000)
    behavior: str = Field(default="", max_length=4000)
    avatar: AgentAvatar | None = None

    @field_validator("name", "provider", "model")
    @classmethod
    def non_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Must not be blank")
        return value


class CreateAgentBody(AgentProfileBody):
    id: str | None = Field(default=None, min_length=1, max_length=128, pattern=r"^[A-Za-z0-9._-]+$")


class UpdateAgentBody(AgentProfileBody):
    name: str = Field(default="", min_length=1, max_length=80)
    tools: list[str] = Field(default_factory=list)


class AgentResponse(BaseModel):
    id: str
    name: str
    title: str = ""
    description: str = ""
    provider: str
    model: str
    tools: list[str]
    system_prompt: str = ""
    reasoning_effort: str = st.effort
    identity: str = ""
    behavior: str = ""
    avatar: AgentAvatar | None = None

class MessageBody(BaseModel):
    # Automatically generates a UUID string on the backend if not provided
    id: str = Field(default_factory=lambda: str(uuid4()), min_length=1, max_length=128)
    content: list[UserContent] = Field(min_length=1, max_length=16)
    session_id: UUID | None = None
    provider_id: str | None = Field(default=None, min_length=1)
    model_id: str | None = Field(default=None, min_length=1)
    agent_id: str | None = Field(default=None, min_length=1, max_length=128)
    thinking_effort: Literal["low", "medium", "high"] | None = None
    previous_msg_id: str | None = None
    next_msg_id: str | None = None

    @model_validator(mode="before")
    @classmethod
    def legacy_text(cls, value):
        if isinstance(value, dict) and "text" in value:
            value = dict(value)
            text = value.pop("text")
            if "content" in value:
                raise ValueError("Supply content or legacy text, not both")
            value["content"] = [{"type": "text", "text": text}]
        return value

    @model_validator(mode="after")
    def content_size(self):
        size = sum(len(part.text.encode("utf-8")) if getattr(part, "text", None) is not None
                   else len(part.base64) * 3 // 4 for part in self.content)
        if size > MAX_MESSAGE_BYTES:
            raise ValueError("Combined message content must be at most 20 MiB")
        return self

    @model_validator(mode="after")
    def complete_model_selection(self):
        if (self.provider_id is None) != (self.model_id is None):
            raise ValueError("Select both the provider and model, or omit both")
        return self

class SessionSummary(BaseModel):
    session_id: UUID
    name: str
    updated_at: datetime
    message_count: int
    provider_id: str
    model: str
    agent_id: str | None = None
    
class SessionModelBody(BaseModel):
    provider_id: str = Field(min_length=1)
    model: str = Field(min_length=1)

class SessionRenameBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)

    @model_validator(mode="after")
    def normalize_name(self):
        self.name = " ".join(self.name.split())
        if not self.name:
            raise ValueError("Conversation name cannot be blank")
        return self

class SessionRenameResponse(BaseModel):
    session_id: UUID
    name: str

class SessionListResponse(BaseModel):
    sessions: list[SessionSummary]
    total: int


def _require_provider(provider_id: str) -> Type[ChatProvider]:
    """Looks up a provider class, turning registry 'unknown provider' errors into 404."""
    try:
        return provider_registry.get_class(provider_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=f"Unknown provider '{provider_id}'") from exc


def _validate_model(spec: Type[ChatProvider], model_id: str) -> None:
    if not isinstance(model_id, str) or not model_id.strip():
        raise HTTPException(status_code=422, detail="A model must be selected")
    if spec.models and not spec.has_model(model_id):
        raise HTTPException(404, detail=f"Unknown model '{model_id}' for {spec.name}")


def _select_model(
    session: ChatSession,
    provider_id: str | None = None,
    model_id: str | None = None,
) -> ChatProvider:

    provider_id = provider_id or session.provider_id or st.provider
    model_id = model_id or session.model or st.model
    spec = _require_provider(provider_id)
    if not spec.is_configured():
        raise HTTPException(status_code=409, detail=f"{spec.name} is not configured")
    _validate_model(spec, model_id)
    session.provider_id = provider_id
    session.model = model_id
    try:
        provider = provider_registry.get(provider_id, model_id)
        session.save_session()
        return provider
    except ValueError as exc:
        raise HTTPException(status_code=409, detail="The provider configuration could not be loaded") from exc


@app.get("/health")
def health():
    return {"status": "ok"}

def _load_required(session_id: str) -> ChatSession:
    try:
        session = load_session(session_id)
    except ValueError as exc:
        raise HTTPException(status_code=500, detail="Stored conversation could not be read") from exc
    if session is None:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


def _get_agent_profile(agent_id: str) -> dict:
    try:
        return read_agent_profile(agent_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Agent not found") from exc
    except (OSError, ValueError, TypeError) as exc:
        logger.exception("Could not read agent profiles")
        raise HTTPException(status_code=500, detail="Agent profiles could not be read") from exc


def _completion_agent(
    data: MessageBody, session: ChatSession | None
) -> tuple[AIAgent, str, str]:
    if session is not None and data.agent_id is not None and session.agent_id != data.agent_id:
        raise HTTPException(status_code=409, detail="Start a new chat to change agents")
    agent_id = session.agent_id if session is not None else data.agent_id
    profile = _get_agent_profile(agent_id) if agent_id is not None else None
    if data.provider_id is not None and data.model_id is not None:
        provider_id, model_id = data.provider_id, data.model_id
    elif session is not None:
        provider_id, model_id = session.provider_id, session.model
    elif profile is not None:
        provider_id, model_id = profile["provider"], profile["model"]
    else:
        provider_id, model_id = st.provider, st.model
    spec = _require_provider(provider_id)
    if not spec.is_configured():
        raise HTTPException(status_code=409, detail=f"{spec.name} is not configured")
    _validate_model(spec, model_id)
    try:
        provider = provider_registry.get(provider_id, model_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail="The provider configuration could not be loaded") from exc
    if profile is not None:
        sections = [f"You are {profile['name']}."]
        for field, label in (
            ("description", "Purpose"), ("identity", "Identity"),
            ("behavior", "Behavior"), ("system_prompt", "Instructions"),
        ):
            if value := (profile.get(field) or "").strip():
                sections.append(f"{label}:\n{value}")
        try:
            agent = agent_from_profile(
                profile, chat_provider=provider, system_prompt="\n\n".join(sections),
                reasoning_effort=data.thinking_effort,
            )
        except (KeyError, ValueError, TypeError) as exc:
            logger.exception("Could not construct a saved agent")
            raise HTTPException(status_code=500, detail="Agent configuration could not be loaded") from exc
    else:
        agent = AIAgent(
            provider=provider, tools=safe_default_registry(), system_prompt=st.system_prompt,
            reasoning_effort=data.thinking_effort or "low",
        )
    return agent, provider_id, model_id


def _configure_session(
    session: ChatSession, agent: AIAgent, provider_id: str, model_id: str, agent_id: str | None
) -> None:
    session.provider_id = provider_id
    session.model = model_id
    session.agent_id = agent_id
    if agent_id is not None:
        session.set_system_prompt(agent.system_prompt)


@dataclass
class Turn:
    data: MessageBody
    session: ChatSession
    human: HumanMessage
    agent: AIAgent | None
    replies: list[ChatMessage]
    usage: dict | None


def _prepare_turn(data: MessageBody):
    # A client-supplied ID also identifies the first turn when a response is lost
    # before the browser learns the new session ID.
    session_id = str(data.session_id or uuid5(NAMESPACE_URL, "myhernes:chat:" + data.id))
    human = build_human_message(data.id, data.content)
    payload = data.model_dump_json(exclude={"id", "session_id"})
    fingerprint = sha256(payload.encode()).hexdigest()
    lock = session_turn_lock(session_id)
    if not lock.acquire(blocking=False):
        raise HTTPException(409, "Another turn is running in this conversation. Retry when it finishes.")
    try:
        existing = _load_required(session_id) if data.session_id else load_session(session_id)
        session = existing or ChatSession(session_id)
        for index, message in enumerate(session.messages):
            if message.type != "human" or message.id != data.id:
                continue
            saved = message.response_metadata.get("request_fingerprint")
            if (saved and saved != fingerprint) or (not saved and message.content != human.content):
                raise HTTPException(409, "This message ID was already used for a different request.")
            end = next((i for i in range(index + 1, len(session.messages))
                        if session.messages[i].type == "human"), len(session.messages))
            turn_messages = session.messages[index + 1:end]
            replies = [m for m in chat_messages(turn_messages) if m.role == "assistant"]
            if not replies:
                raise HTTPException(409, "This turn has no saved reply. Check the conversation before sending again.")
            usage = next((getattr(m, "usage_metadata", None) for m in reversed(turn_messages) if m.type == "ai"), None)
            yield Turn(data, session, human, None, replies, usage)
            return
        if data.id in session.pending_turns:
            raise HTTPException(409, "This turn was interrupted. Review its effects before sending again.",
                                headers={"X-MyHernes-Turn": "interrupted"})
        agent, provider_id, model_id = _completion_agent(data, existing)
        _configure_session(session, agent, provider_id, model_id, session.agent_id or data.agent_id)
        human.response_metadata["request_fingerprint"] = fingerprint
        # Commit the receipt before any provider or tool call. A crash leaves an
        # ambiguous attempt blocked until the caller chooses a new message ID.
        session.pending_turns[data.id] = fingerprint
        session.save_session()
        del session.pending_turns[data.id]
        yield Turn(data, session, human, agent, [], None)
    finally:
        lock.release()


@app.post("/v1/completion")
def get_agent_reply(turn: Turn = Depends(_prepare_turn)):
    if turn.agent is not None:
        try:
            for _ in turn.agent.call_evnets(turn.human, turn.session, userMessage_id=turn.data.id):
                pass
        except Exception as exc:
            logger.exception("Chat turn failed")
            raise HTTPException(502, "The provider could not complete this response.") from exc
        turn.replies = [m for m in chat_messages(turn.session.messages) if m.role == "assistant"]
        turn.usage = next((getattr(m, "usage_metadata", None) for m in reversed(turn.session.messages) if m.type == "ai"), None)
    reply = turn.replies[-1]
    return {
        **reply.model_dump(), "session_id": turn.session.id, "agent_id": turn.session.agent_id,
        "userMessage_id": turn.data.id, "type": "ai", "reply_to": turn.data.id, "usage_metadata": turn.usage,
    }


@app.get("/v1/sessions/{session_id}", response_model=SessionHistory)
def get_session_history(session_id: UUID):
    session = _load_required(str(session_id))
    return SessionHistory(
        session_id=session.id, name=session.name, provider_id=session.provider_id,
        model=session.model, agent_id=session.agent_id, messages=chat_messages(session.messages),
    )


@app.patch("/v1/sessions/{session_id}", response_model=SessionRenameResponse)
def rename_session(session_id: UUID, data: SessionRenameBody):
    """Rename a conversation. Send `{"name": "My chat"}` (1–80 characters).

    Returns `{"session_id": "<uuid>", "name": "My chat"}`. Whitespace
    is normalized; blank names return 422 and missing sessions return 404.
    """
    with session_turn_lock(str(session_id)):
        session = _load_required(str(session_id))
        session.rename_session(data.name)
        session.save_session()
    return {"session_id": session.id, "name": session.name}


@app.delete("/v1/sessions/{session_id}", status_code=204)
def delete_session(session_id: UUID):
    """Permanently delete a conversation, or return 404 if it is missing."""
    with session_turn_lock(str(session_id)):
        path = SESSION_DIRECTORY / f"{session_id}.json"
        try:
            path.unlink()
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="Session not found") from exc


@app.patch("/v1/sessions/{session_id}/model")
def set_session_model(session_id: UUID, data: SessionModelBody):
    with session_turn_lock(str(session_id)):
        session = _load_required(str(session_id))
        _select_model(session, data.provider_id, data.model)
    return {"session_id": session.id, "provider_id": session.provider_id, "model": session.model}


@app.post("/v1/completion/stream")
def stream_agent_reply(turn: Turn = Depends(_prepare_turn)):
    def frame(event_type, payload):
        return f"data: {json.dumps(chat_event(event_type, payload))}\n\n"

    def events():
        session = turn.session
        try:
            yield frame("session", {"session_id": session.id, "agent_id": session.agent_id,
                                    "provider_id": session.provider_id, "model": session.model})
            if turn.agent is None:
                for reply in turn.replies:
                    yield frame("message_start", {"message_id": reply.id,
                                "provider_id": reply.provider_id or session.provider_id,
                                "model": reply.model or session.model})
                    yield frame("message_complete", {"message": reply.model_dump()})
                reply = turn.replies[-1]
                yield frame("turn_complete", {"message_id": reply.id, "content": reply.content, "usage": turn.usage or {}})
            else:
                for event in turn.agent.call_evnets(turn.human, session, userMessage_id=turn.data.id):
                    if event.type == "error":
                        continue  # The runtime re-raises; emit one public error below.
                    yield frame(event.type, event.data)
        except Exception:
            logger.exception("Chat stream failed")
            yield frame("error", {"message": "The provider could not complete this response."})
        yield "data: [DONE]\n\n"

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@app.get("/v1/sessions", response_model=SessionListResponse)
def get_all_sessions(
    limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0),
    q: str = Query("", max_length=200), agent_id: str | None = Query(None, max_length=128),
    sort: Literal["recent", "oldest", "name"] = "recent",
):
    return session_catalog.list_sessions(SESSION_DIRECTORY, limit, offset, q, agent_id, sort)


from concurrent.futures import ThreadPoolExecutor

CACHE_TTL = 300  # Cache for 5 minutes

def _fetch_provider_dict(provider):
    t0 = time.perf_counter()
    configured = provider.is_configured() if callable(provider.is_configured) else provider.is_configured
    error = None
    try:
        models = provider.get_available_models() if configured else []
    except Exception:
        logger.warning("Could not load models for %s", provider.id, exc_info=True)
        models = []
        error = "Could not load this provider's models. Try refreshing."
    elapsed = (time.perf_counter() - t0) * 1000
    logger.info(f"Provider {provider.id} loaded in {elapsed:.1f}ms")
    return {
        "provider_id": provider.id,
        "name": provider.name,
        "configured": configured,
        "env_key": provider.env_key,
        "base_url": provider.base_url,
        "models": models,
        "error": error,
    }

@app.get("/v1/providers")
def get_providers(refresh: bool = False):
    now = time.time()
    with _providers_lock:
        revision = _PROVIDERS_CACHE["revision"]
        if not refresh and _PROVIDERS_CACHE["data"] and now - _PROVIDERS_CACHE["timestamp"] < CACHE_TTL:
            return _PROVIDERS_CACHE["data"]

    providers = provider_registry.get_all_providers()
    
    with ThreadPoolExecutor(max_workers=max(1, len(providers))) as executor:
        provider_list = list(executor.map(_fetch_provider_dict, providers))

    response = {
        "providers": provider_list,
        "default_provider_id": st.provider,
        "default_model": st.model,
    }
    with _providers_lock:
        # A callback may have changed credentials while the catalogs loaded.
        if _PROVIDERS_CACHE["revision"] == revision:
            _PROVIDERS_CACHE["data"] = response
            _PROVIDERS_CACHE["timestamp"] = now
    return response


def _validate_agent_model(provider: str, model: str) -> None:
    spec = _require_provider(provider)
    if not spec.is_configured():
        raise HTTPException(status_code=409, detail=f"{spec.name} is not configured")
    _validate_model(spec, model)


def _validate_agent_tools(tools: list[str] | None) -> None:
    available_tools = {tool.name for tool in registry.all()}
    unknown = [name for name in tools or [] if name not in available_tools]
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unknown tools: {', '.join(unknown)}")


@app.get("/v1/tools")
def get_tools():
    return {"tools": [{"name": tool.name, "description": tool.description} for tool in registry.all()]}


@app.post("/v1/create_agent", response_model=AgentResponse, status_code=201)
def create_agent_route(data: CreateAgentBody):
    """Create and persist an agent from a JSON object; return its saved details."""
    _validate_agent_model(data.provider, data.model)
    _validate_agent_tools(data.tools)
    try:
        with AGENT_PROFILE_LOCK:
            agent = build_agent(**data.model_dump())
            return read_agent_profile(agent.id)
    except DuplicateAgentId as exc:
        raise HTTPException(status_code=409, detail="An agent with that ID already exists") from exc
    except (OSError, ValueError, KeyError, TypeError) as exc:
        logger.exception("Could not create agent")
        raise HTTPException(status_code=500, detail="Agent could not be created or saved") from exc


@app.patch("/v1/agents/{agent_id}", response_model=AgentResponse)
def update_agent_route(agent_id: str, data: UpdateAgentBody):
    changes = data.model_dump(exclude_unset=True)
    _validate_agent_tools(changes.get("tools"))
    if "tools" in changes:
        changes["tools"] = list(dict.fromkeys(changes["tools"]))
    try:
        with AGENT_PROFILE_LOCK:
            current = _get_agent_profile(agent_id)
            if not changes:
                return current
            provider = changes.get("provider", current["provider"])
            model = changes.get("model", current["model"])
            if (provider, model) != (current["provider"], current["model"]):
                _validate_agent_model(provider, model)
            updated = AgentResponse.model_validate({**current, **changes})
            update_agent_profile(agent_id, changes)
            return updated
    except (OSError, ValueError, KeyError, TypeError) as exc:
        logger.exception("Could not update agent")
        raise HTTPException(status_code=500, detail="Agent could not be updated or saved") from exc


@app.get("/v1/load_agents", response_model=list[AgentResponse])
def load_agents_route():
    """Load and return all saved agents."""
    try:
        return [AgentResponse.model_validate(profile) for profile in read_agent_profiles()]
    except (OSError, ValueError, KeyError, TypeError) as exc:
        logger.exception("Could not load agents")
        raise HTTPException(status_code=500, detail="Agents could not be loaded") from exc
