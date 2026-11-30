from base64 import b64decode
from binascii import Error as Base64Error
from pathlib import Path
from urllib.parse import quote
from uuid import UUID, uuid4, uuid5, NAMESPACE_URL
import json
import asyncio
import logging
import sqlite3
from datetime import datetime
from typing import Literal, Type

from langchain_core.messages import HumanMessage
import time

from contextlib import asynccontextmanager, closing
from dataclasses import dataclass
from hashlib import sha256
from threading import Lock

from fastapi import FastAPI, HTTPException, Depends, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from api.v1 import codex_auth, google_auth, provider_connections
from api.v1 import session_catalog, terminal_approval
from api.v1.access import WorkspaceAccess, CallbackLogFilter, workspace_token
from pydantic import BaseModel, ConfigDict, Field, SecretStr, ValidationError, field_validator, model_validator
from starlette.concurrency import iterate_in_threadpool

from myhernes.config import Settings as st, config
from main import (
    AGENT_PROFILE_LOCK, BuiltInAgentDeletion, DuplicateAgentId, agent_from_profile, create_agent as build_agent,
    delete_agent_profile,
    read_agent_profile, read_agent_profiles, read_agent_registry, set_default_agent, update_agent_profile,
)
from myhernes.core import session_store
from myhernes.gateway import telegram
from myhernes.core.agent import AIAgent, CLIENT_ERROR_MESSAGE
from myhernes.core.context import ContextLimitExceeded
from myhernes.utils.chat_schema import ChatMessage, SessionHistory, chat_event, chat_messages
from myhernes.providers.base import ChatProvider
from myhernes.providers.registry import provider_registry
from myhernes.utils.user_message import UserContent, build_human_message, MAX_MESSAGE_BYTES

from myhernes.core.session import (
    ChatSession, create_session, load_session, open_primary_session, session_lock, session_turn_lock,
)
from fastapi.responses import StreamingResponse
from myhernes.tools.artifacts import read_artifact
from myhernes.tools.clarify import ClarifyInput, ClarifyTool
from myhernes.tools.projects import project_workspace
from myhernes.tools.schedule import start_scheduler
from myhernes.tools.memory import (
    MemoryInclusion, MemoryNote, NoteText, add_memory, edit_memory, forget_memory, list_memory,
)
from myhernes.tools.terminal import TerminalInput, TerminalTool
from myhernes.tools.utils.approved import ApprovedTool
from myhernes.tools.utils.context import AgentWorkspace
from myhernes.tools.utils.registry import HOST_ONLY_TOOL_NAMES, SAFE_DEFAULT_TOOL_NAMES, registry

@asynccontextmanager
async def lifespan(app: FastAPI):
    token = workspace_token()
    read_agent_registry()
    scheduler = start_scheduler()
    connector = asyncio.create_task(telegram.poll(app, token))
    try:
        yield
    finally:
        scheduler.set()
        connector.cancel()
        await asyncio.gather(connector, return_exceptions=True)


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
app.include_router(provider_connections.router)
app.include_router(terminal_approval.router)


class TelegramSetup(BaseModel):
    token: SecretStr = Field(min_length=1, max_length=256)
    owner_id: int = Field(gt=0, le=2**52)


class Appearance(BaseModel):
    theme: Literal["dark", "light"]


class StarredModel(BaseModel):
    provider_id: str = Field(min_length=1, max_length=128)
    model: str = Field(min_length=1, max_length=512)
    starred: bool


@app.get("/v1/preferences")
def preferences():
    data = config.get("preferences", {})
    return {"theme": data.get("theme"), "starred_models": data.get("starred_models")}


@app.put("/v1/preferences/theme")
def save_theme(body: Appearance):
    with config.lock():
        config.set("preferences", {**config.get("preferences", {}), "theme": body.theme})
    return {"theme": body.theme}


class PreviousPreferences(BaseModel):
    theme: Literal["dark", "light"] | None = None
    starred_models: list[tuple[str, str]] = Field(default_factory=list, max_length=2000)


@app.post("/v1/preferences/import")
def import_preferences(body: PreviousPreferences):
    with config.lock():
        prefs = config.get("preferences", {})
        if body.theme:
            prefs.setdefault("theme", body.theme)
        prefs.setdefault("starred_models", [
            json.dumps(pair, ensure_ascii=False, separators=(",", ":")) for pair in body.starred_models
            if all(0 < len(value) <= 512 for value in pair)
        ])
        config.set("preferences", prefs)
        return preferences()


@app.put("/v1/preferences/star")
def star_model(body: StarredModel):
    key = json.dumps([body.provider_id, body.model], ensure_ascii=False, separators=(",", ":"))
    with config.lock():
        prefs = config.get("preferences", {})
        stars = set(prefs.get("starred_models", []))
        if body.starred:
            stars.add(key)
        else:
            stars.discard(key)
        prefs["starred_models"] = sorted(stars)
        config.set("preferences", prefs)
    return {"starred_models": prefs["starred_models"]}


@app.get("/v1/integrations/telegram", dependencies=[Depends(codex_auth.require_local)])
def telegram_status():
    saved = config.get("telegram", {})
    return {"configured": bool(saved.get("token")), "username": saved.get("username"), "owner_id": saved.get("owner_id")}


@app.put("/v1/integrations/telegram", dependencies=[Depends(codex_auth.require_local)])
def setup_telegram(body: TelegramSetup):
    try:
        telegram.configure(body.token.get_secret_value().strip(), body.owner_id)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    return telegram_status()


@app.delete("/v1/integrations/telegram", dependencies=[Depends(codex_auth.require_local)])
def disconnect_telegram():
    config.set("telegram", {})
    return telegram_status()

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
    allow_shared_workspace: bool = False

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
    allow_shared_workspace: bool = False


class MemoryWriteBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: NoteText = Field(min_length=1)
    inclusion: MemoryInclusion = "searchable"


class MemoryListResponse(BaseModel):
    notes: list[MemoryNote]
    next_offset: int | None


class AgentRegistryResponse(BaseModel):
    agents: list[AgentResponse]
    default_agent_id: str
    built_in_agent_id: str


class DefaultAgentBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    agent_id: str = Field(min_length=1, max_length=128)


class DefaultAgentResponse(BaseModel):
    default_agent_id: str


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
    is_primary: bool = False
    last_reply: str | None = None
    last_reply_at: datetime | None = None
    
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


class SessionPointer(BaseModel):
    session_id: UUID
    agent_id: str


class BranchBody(BaseModel):
    message_id: str = Field(min_length=1, max_length=512)


class CompactionResponse(BaseModel):
    compacted: bool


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


def _cached_context_window(provider_id: str, model_id: str) -> int | None:
    with _providers_lock:
        catalog = _PROVIDERS_CACHE["data"]
    for provider in catalog["providers"] if catalog else []:
        if provider["provider_id"] == provider_id:
            return next((model.context_window for model in provider["models"] if model.id == model_id), None)
    return None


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
        session.model_override = True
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


def _agent_registry() -> dict:
    try:
        return read_agent_registry()
    except (OSError, ValueError, TypeError) as exc:
        logger.exception("Could not read agent registry")
        raise HTTPException(status_code=500, detail="Agent profiles could not be read") from exc


def _completion_agent(
    session: ChatSession | None, *, agent_id: str | None = None,
    provider_id: str | None = None, model_id: str | None = None, thinking_effort: str | None = None,
    terminal_permission: terminal_approval.TerminalPermission | None = None,
) -> tuple[AIAgent, str, str]:
    catalog = _agent_registry()
    if session is None:
        agent_id = agent_id or catalog["default_agent_id"]
    else:
        owner_id = session.agent_id or catalog["built_in_agent_id"]
        if agent_id is not None and agent_id != owner_id:
            raise HTTPException(status_code=409, detail="Start a new chat to change agents")
        agent_id = owner_id
    profile = next((item for item in catalog["agent"] if item["id"] == agent_id), None)
    if profile is None:
        raise HTTPException(status_code=404, detail="Agent not found")
    if provider_id is None or model_id is None:
        if session is not None and session.model_override:
            provider_id, model_id = session.provider_id, session.model
        else:
            provider_id, model_id = profile["provider"], profile["model"]
    spec = _require_provider(provider_id)
    if not spec.is_configured():
        raise HTTPException(status_code=409, detail=f"{spec.name} is not configured")
    _validate_model(spec, model_id)
    try:
        provider = provider_registry.get(provider_id, model_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail="The provider configuration could not be loaded") from exc
    try:
        sections = [f"You are {profile['name']}."]
        for field, label in (
            ("description", "Purpose"), ("identity", "Identity"),
            ("behavior", "Behavior"), ("system_prompt", "Instructions"),
        ):
            if value := (profile.get(field) or "").strip():
                sections.append(f"{label}:\n{value}")
        agent = agent_from_profile(
            profile, chat_provider=provider, system_prompt="\n\n".join(sections),
            reasoning_effort=thinking_effort,
            context_window=_cached_context_window(provider_id, model_id),
            terminal_approval=terminal_permission,
        )
    except (AttributeError, KeyError, ValueError, TypeError) as exc:
        logger.exception("Could not construct a saved agent")
        raise HTTPException(status_code=500, detail="Agent configuration could not be loaded") from exc
    return agent, provider_id, model_id


@dataclass
class Turn:
    data: MessageBody
    session: ChatSession
    human: HumanMessage
    agent: AIAgent | None
    replies: list[ChatMessage]
    usage: dict | None
    terminal_permission: terminal_approval.TerminalPermission | None = None


def _prepare_turn(data: MessageBody, request: Request):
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
        if data.agent_id is not None and existing is not None:
            owner_id = existing.agent_id or _agent_registry()["built_in_agent_id"]
            if owner_id != data.agent_id:
                raise HTTPException(status_code=409, detail="Start a new chat to change agents")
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
        terminal_permission = None
        if request.url.path == "/v1/completion/stream" and st.approval == "ask" and terminal_approval.local_client(request):
            terminal_permission = terminal_approval.TerminalPermission()
        agent, provider_id, model_id = _completion_agent(
            existing, agent_id=data.agent_id, provider_id=data.provider_id, model_id=data.model_id,
            thinking_effort=data.thinking_effort,
            terminal_permission=terminal_permission,
        )
        session.agent_id = agent.id
        session.provider_id = provider_id
        session.model = model_id
        session.model_override = session.model_override or data.provider_id is not None
        session.set_system_prompt(agent.system_prompt)
        try:
            agent.validate_context(session, human)
        except ContextLimitExceeded as exc:
            raise HTTPException(413, str(exc)) from exc
        human.response_metadata["request_fingerprint"] = fingerprint
        # Commit the receipt before any provider or tool call. A crash leaves an
        # ambiguous attempt blocked until the caller chooses a new message ID.
        session.pending_turns[data.id] = fingerprint
        session.save_session()
        del session.pending_turns[data.id]
        yield Turn(data, session, human, agent, [], None, terminal_permission)
    finally:
        lock.release()


@app.post("/v1/completion")
def get_agent_reply(turn: Turn = Depends(_prepare_turn)):
    if turn.agent is not None:
        try:
            for event in turn.agent.call_events(turn.human, turn.session, user_message_id=turn.data.id):
                if event.type == "error":
                    raise HTTPException(502, "The provider could not complete this response.")
        except ContextLimitExceeded as exc:
            raise HTTPException(413, str(exc)) from exc
        except HTTPException:
            raise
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


def _session_history(session: ChatSession) -> SessionHistory:
    return SessionHistory(
        session_id=session.id, name=session.name, provider_id=session.provider_id,
        model=session.model, agent_id=session.agent_id, model_override=session.model_override,
        is_primary=session.is_primary, branched_from=session.branched_from,
        messages=chat_messages(session.messages),
    )


@app.put("/v1/agents/{agent_id}/primary-session", response_model=SessionHistory)
def get_or_create_primary_session(agent_id: str):
    profile = _get_agent_profile(agent_id)
    try:
        session = open_primary_session(agent_id, profile["provider"], profile["model"])
    except (OSError, ValueError) as exc:
        logger.exception("Could not open the primary thread")
        raise HTTPException(500, "The primary thread could not be opened.") from exc
    return _session_history(session)


@app.post("/v1/agents/{agent_id}/sessions", response_model=SessionPointer, status_code=201)
def create_agent_session(agent_id: str):
    profile = _get_agent_profile(agent_id)
    session = create_session()
    session.agent_id = agent_id
    session.provider_id, session.model = profile["provider"], profile["model"]
    session.save_session()
    return SessionPointer(session_id=session.id, agent_id=agent_id)


@app.get("/v1/sessions/{session_id}", response_model=SessionHistory)
def get_session_history(session_id: UUID):
    return _session_history(_load_required(str(session_id)))


@app.post("/v1/sessions/{session_id}/branch", response_model=SessionPointer, status_code=201)
def branch_session(session_id: UUID, data: BranchBody):
    source = _load_required(str(session_id))
    agent_id = source.agent_id or _agent_registry()["built_in_agent_id"]
    try:
        branch = source.branch(data.message_id, agent_id)
    except KeyError as exc:
        raise HTTPException(404, "Message not found in this conversation.") from exc
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return SessionPointer(session_id=branch.id, agent_id=agent_id)


@app.post("/v1/sessions/{session_id}/compact", response_model=CompactionResponse)
def compact_session(session_id: UUID):
    lock = session_turn_lock(str(session_id))
    if not lock.acquire(blocking=False):
        raise HTTPException(409, "Another turn is running in this conversation. Retry when it finishes.")
    try:
        session = _load_required(str(session_id))
        if not any(isinstance(message, HumanMessage) for message in session.messages):
            return CompactionResponse(compacted=False)
        agent, _, _ = _completion_agent(session)
        try:
            compacted = agent.compact_context(session, force=True)
        except Exception as exc:
            logger.exception("Manual context compaction failed")
            raise HTTPException(502, "The provider could not compact this conversation.") from exc
        if compacted:
            session.save_session()
        return CompactionResponse(compacted=compacted)
    finally:
        lock.release()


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
        session = _load_required(str(session_id))
        if session.is_primary:
            raise HTTPException(409, "The bot's primary thread cannot be deleted.")
        with session_lock(str(session_id)):
            if not session_store.delete(SESSION_DIRECTORY, str(session_id)):
                raise HTTPException(404, "Session not found")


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

    async def events():
        session = turn.session
        try:
            yield frame("session", {"session_id": session.id, "agent_id": session.agent_id,
                                    "provider_id": session.provider_id, "model": session.model,
                                    "model_override": session.model_override})
            if turn.agent is None:
                for reply in turn.replies:
                    yield frame("message_start", {"message_id": reply.id,
                                "provider_id": reply.provider_id or session.provider_id,
                                "model": reply.model or session.model})
                    yield frame("message_complete", {"message": reply.model_dump()})
                reply = turn.replies[-1]
                yield frame("turn_complete", {"message_id": reply.id, "content": reply.content, "usage": turn.usage or {}})
            else:
                approval_tools = {tool.name: tool for tool in turn.agent.tools.all()
                                  if isinstance(tool, (TerminalTool, ApprovedTool))}
                permission = turn.terminal_permission
                with closing(turn.agent.call_events(turn.human, session, user_message_id=turn.data.id)) as stream:
                    async for event in iterate_in_threadpool(stream):
                        if event.type == "title":
                            continue  # Titles are persisted and returned by the session endpoints.
                        if event.type == "error" and event.data["message"] == CLIENT_ERROR_MESSAGE:
                            yield frame("error", {"message": "The provider could not complete this response."})
                            break
                        if permission is not None and event.type == "tool_start":
                            tool = approval_tools.get(event.data["name"])
                            args = event.data["args"]
                            workspace = project_workspace(turn.agent.workspace, session.id) if isinstance(tool, ApprovedTool) else turn.agent.workspace
                            details = _approval_details(tool, args, workspace)
                            if details is not None:
                                with terminal_approval.request_approval(session.id, tool=details.get("tool")) as (approval_id, pending):
                                    yield frame("terminal_approval", {
                                        "session_id": session.id, "approval_id": str(approval_id), **details,
                                    })
                                    permission.decision = (details["command"], await pending.denial())
                                    permission.response = pending.response
                        yield frame(event.type, event.data)
        except ContextLimitExceeded as exc:
            yield frame("error", {"message": str(exc)})
        except Exception:
            logger.exception("Chat stream failed")
            yield frame("error", {"message": "The provider could not complete this response."})
        yield "data: [DONE]\n\n"

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


def _approval_details(tool, args: dict, workspace: AgentWorkspace) -> dict | None:
    if isinstance(tool, TerminalTool):
        try:
            terminal = TerminalInput.model_validate(args)
        except ValidationError:
            return None  # The runtime reports argument errors normally.
        return {"command": terminal.command, "cwd": tool.shell.cwd, "timeout": terminal.timeout}
    if isinstance(tool, ApprovedTool):
        try:
            command = tool.approval_command(args)
        except (TypeError, ValueError):
            return None
        if len(command) <= 128 * 1024:
            details = {"command": command, "cwd": str(workspace.root()), "timeout": tool.approval_timeout, "tool": tool.name}
            if isinstance(tool, ClarifyTool):
                details.update(ClarifyInput.model_validate(args).model_dump())
            return details
    return None


@app.get("/v1/sessions", response_model=SessionListResponse)
def get_all_sessions(
    limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0),
    q: str = Query("", max_length=200), agent_id: str | None = Query(None, max_length=128),
    sort: Literal["recent", "oldest", "name"] = "recent",
):
    built_in_id = _agent_registry()["built_in_agent_id"] if agent_id and agent_id != "default" else None
    return session_catalog.list_sessions(SESSION_DIRECTORY, limit, offset, q, agent_id, sort, built_in_id)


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
    return {"tools": [
        {"name": tool.name, "description": tool.description,
         "default_enabled": tool.name in SAFE_DEFAULT_TOOL_NAMES,
         "requires_approval": isinstance(tool, (TerminalTool, ApprovedTool))}
        for tool in registry.all()
        if tool.name not in HOST_ONLY_TOOL_NAMES or (tool.name == "terminal" and st.approval == "ask")
        if not isinstance(tool, ApprovedTool) or st.approval == "ask"
    ]}


@app.get("/v1/artifacts/{artifact_id}")
def download_artifact(artifact_id: str):
    artifact = read_artifact(artifact_id)
    if artifact is None:
        raise HTTPException(status_code=404, detail="Artifact not found")
    return Response(artifact.content, media_type="application/octet-stream", headers={
        "Content-Disposition": "attachment; filename*=UTF-8''" + quote(artifact.filename, safe=""),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
    })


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


@app.delete("/v1/agents/{agent_id}", response_model=DefaultAgentResponse)
def delete_agent_route(agent_id: str):
    try:
        return {"default_agent_id": delete_agent_profile(agent_id)}
    except BuiltInAgentDeletion as exc:
        raise HTTPException(409, "The built-in bot cannot be deleted.") from exc
    except KeyError as exc:
        raise HTTPException(404, "Agent not found") from exc
    except (OSError, ValueError, TypeError) as exc:
        logger.exception("Could not delete agent profile")
        raise HTTPException(500, "The bot could not be deleted.") from exc


@app.get("/v1/agents/{agent_id}/workspace")
def get_agent_workspace(agent_id: str):
    profile = _get_agent_profile(agent_id)
    workspace = AgentWorkspace(agent_id, profile.get("allow_shared_workspace") is True)
    try:
        private = workspace.root()
        shared = workspace.root(shared=True) if workspace.allow_shared else None
    except OSError as exc:
        logger.exception("Could not open agent workspace")
        raise HTTPException(500, "Could not open the agent workspace") from exc
    return {"private_path": str(private), "shared_path": str(shared) if shared else None}


@app.get("/v1/agents/{agent_id}/memory", response_model=MemoryListResponse)
def get_agent_memory(
    agent_id: str, q: str = Query("", max_length=250),
    limit: int = Query(8, ge=1, le=8), offset: int = Query(0, ge=0, le=500),
):
    _get_agent_profile(agent_id)
    try:
        notes, next_offset = list_memory(agent_id, q.strip(), limit, offset)
    except (OSError, sqlite3.Error) as exc:
        logger.exception("Could not read agent memory")
        raise HTTPException(500, "Could not read agent memory") from exc
    return MemoryListResponse(notes=notes, next_offset=next_offset)


@app.post("/v1/agents/{agent_id}/memory", response_model=MemoryNote, status_code=201)
def create_agent_memory(agent_id: str, data: MemoryWriteBody):
    _get_agent_profile(agent_id)
    try:
        return add_memory(agent_id, data.note, data.inclusion)
    except OverflowError as exc:
        raise HTTPException(409, str(exc)) from exc
    except (OSError, sqlite3.Error) as exc:
        logger.exception("Could not save agent memory")
        raise HTTPException(500, "Could not save agent memory") from exc


@app.patch("/v1/agents/{agent_id}/memory/{note_id}", response_model=MemoryNote)
def update_agent_memory(agent_id: str, note_id: str, data: MemoryWriteBody):
    _get_agent_profile(agent_id)
    try:
        note = edit_memory(agent_id, note_id, data.note, data.inclusion)
    except (OSError, sqlite3.Error) as exc:
        logger.exception("Could not update agent memory")
        raise HTTPException(500, "Could not update agent memory") from exc
    if note is None:
        raise HTTPException(404, "Memory note not found")
    return note


@app.delete("/v1/agents/{agent_id}/memory/{note_id}", status_code=204)
def delete_agent_memory(agent_id: str, note_id: str):
    _get_agent_profile(agent_id)
    try:
        deleted = forget_memory(agent_id, note_id)
    except (OSError, sqlite3.Error) as exc:
        logger.exception("Could not remove agent memory")
        raise HTTPException(500, "Could not remove agent memory") from exc
    if not deleted:
        raise HTTPException(404, "Memory note not found")


@app.get("/v1/agent-registry", response_model=AgentRegistryResponse)
def get_agent_registry():
    catalog = _agent_registry()
    return AgentRegistryResponse(
        agents=catalog["agent"], default_agent_id=catalog["default_agent_id"],
        built_in_agent_id=catalog["built_in_agent_id"],
    )


@app.put("/v1/agent-registry/default", response_model=DefaultAgentResponse)
def update_default_agent(data: DefaultAgentBody):
    try:
        return {"default_agent_id": set_default_agent(data.agent_id)}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Agent not found") from exc
    except (OSError, ValueError, TypeError) as exc:
        logger.exception("Could not save default agent")
        raise HTTPException(status_code=500, detail="Default agent could not be saved") from exc


@app.get("/v1/load_agents", response_model=list[AgentResponse])
def load_agents_route():
    """Load and return all saved agents."""
    try:
        return [AgentResponse.model_validate(profile) for profile in read_agent_profiles()]
    except (OSError, ValueError, KeyError, TypeError) as exc:
        logger.exception("Could not load agents")
        raise HTTPException(status_code=500, detail="Agents could not be loaded") from exc
