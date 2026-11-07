import os
from pathlib import Path
from uuid import UUID, uuid4
import json
import logging
from datetime import datetime, timezone
from typing import Literal, Type
from threading import Lock
import time

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from config import Settings as st
from main import create_agent as build_agent, load_agents
from myhernes.core.agent import AIAgent
from myhernes.utils.chat_schema import SessionHistory, chat_event, chat_messages, message_text
from myhernes.providers.base import ChatProvider
from myhernes.providers.registry import provider_registry
from myhernes.utils.user_message import UserContent, build_human_message, MAX_MESSAGE_BYTES

from myhernes.session import ChatSession, load_session, session_turn_lock
from fastapi.responses import StreamingResponse
from myhernes.tools.utils.registry import registry

app = FastAPI()
# Dev-friendly: allow the configured origin plus common Next.js dev ports
# (3000 can be occupied by another local app, pushing the dev server to 3001/3002).
_dev_ports = [f"http://localhost:{port}" for port in (3000, 3001, 3002)]
app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("FRONTEND_ORIGIN", "http://localhost:3000"), *_dev_ports],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

logger = logging.getLogger(__name__)
SESSION_DIRECTORY = Path(st.sessions_dir)
_AGENT_CREATION_LOCK = Lock()


class CreateAgentBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=80)
    id: str | None = Field(default=None, min_length=1)
    title: str = ""
    description: str = ""
    provider: str = Field(default=st.provider, min_length=1)
    model: str = Field(default=st.model, min_length=1)
    tools: list[str] | None = None
    system_prompt: str = st.system_prompt
    reasoning_effort: Literal["low", "medium", "high"] = st.effort

    @field_validator("name", "id", "provider", "model")
    @classmethod
    def non_blank(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            raise ValueError("Must not be blank")
        return value


class AgentResponse(BaseModel):
    id: str
    name: str
    title: str
    description: str
    provider: str
    model: str
    tools: list[str]
    system_prompt: str
    reasoning_effort: str

class MessageBody(BaseModel):
    # Automatically generates a UUID string on the backend if not provided
    id: str = Field(default_factory=lambda: str(uuid4()))
    content: list[UserContent] = Field(min_length=1, max_length=16)
    session_id: UUID | None = None
    provider_id: str
    model_id: str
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

class SessionSummary(BaseModel):
    session_id: UUID
    name: str
    updated_at: datetime
    message_count: int
    provider_id: str
    model: str
    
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
        raise HTTPException(status_code=409, detail=str(exc)) from exc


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


def _prepare_completion(data: MessageBody) -> tuple[str, ChatProvider]:
    # Validate and construct before sending SSE headers so invalid selections
    # are ordinary HTTP errors. No LLM call happens here.
    spec = _require_provider(data.provider_id)
    if not spec.is_configured():
        raise HTTPException(status_code=409, detail=f"{spec.name} is not configured")
    _validate_model(spec, data.model_id)
    if data.session_id:
        _load_required(str(data.session_id))
    try:
        provider = provider_registry.get(data.provider_id, data.model_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return str(data.session_id or uuid4()), provider


def _completion_session(session_id: str, data: MessageBody) -> ChatSession:
    # Must run INSIDE the lock: loading before waiting loses concurrent turns.
    session = _load_required(session_id) if data.session_id else ChatSession(session_id)
    session.provider_id = data.provider_id
    session.model = data.model_id
    session.save_session()
    return session


@app.post("/v1/completion")
def get_agent_reply(data: MessageBody):
    session_id, provider = _prepare_completion(data)
    userMessage = build_human_message(data.id, data.content)
    with session_turn_lock(session_id):
        session = _completion_session(session_id, data)
        agent = AIAgent(
            provider=provider, tools=registry, system_prompt=st.system_prompt,
            reasoning_effort=data.thinking_effort or "low",
        )
        # Same event path as streaming, including stable user/assistant IDs.
        for _ in agent.call_evnets(userMessage, session, userMessage_id=data.id):
            pass
        messages = chat_messages(session.messages)
        reply = next(message for message in reversed(messages) if message.role == "assistant")
    return {
        **reply.model_dump(), "session_id": session_id, "userMessage_id": data.id,
        "type": "ai", "reply_to": data.id,
        "usage_metadata": next(
            (getattr(message, "usage_metadata", None) for message in reversed(session.messages) if message.type == "ai"), None,
        ),
    }


@app.get("/v1/sessions/{session_id}", response_model=SessionHistory)
def get_session_history(session_id: UUID):
    session = _load_required(str(session_id))
    return SessionHistory(
        session_id=session.id, name=session.name, provider_id=session.provider_id,
        model=session.model, messages=chat_messages(session.messages),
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
def StreamAgentReply(data: MessageBody):
    session_id, provider = _prepare_completion(data)

    def frame(event_type, payload):
        return f"data: {json.dumps(chat_event(event_type, payload))}\n\n"

    userMessage = build_human_message(data.id, data.content)
    def event_generator():
        error_sent = False
        try:
            with session_turn_lock(session_id):
                session = _completion_session(session_id, data)
                agent = AIAgent(
                    provider=provider, tools=registry, system_prompt=st.system_prompt,
                    reasoning_effort=data.thinking_effort or "low",
                )
                yield frame("session", {
                    "session_id": session_id, "provider_id": session.provider_id, "model": session.model,
                })
                for event in agent.call_evnets(userMessage, session, userMessage_id=data.id):
                    error_sent = error_sent or event.type == "error"
                    yield frame(event.type, event.data)
        except Exception as exc:
            logger.exception("stream failed")
            if not error_sent:
                yield frame("error", {"message": str(exc)})
        yield "data: [DONE]\n\n"

    return StreamingResponse(
        event_generator(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/v1/sessions", response_model=SessionListResponse)
def get_all_sessions():
    if not SESSION_DIRECTORY.is_dir():
        return {"sessions": [], "total": 0}

    session_files = sorted(
        SESSION_DIRECTORY.glob("*.json"),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )
    sessions = []

    for session_file in session_files:
        try:
            session_id = UUID(session_file.stem)
            session = load_session(str(session_id))
            if session is None:
                logger.warning("Session file vanished mid-read: %s", session_file)
                continue
            messages = [
                message
                for message in session.messages
                if getattr(message, "type", None) in {"human", "ai"}
                and (message_text(message.content).strip() or message.response_metadata.get("user_parts"))
            ]

            name = session.name.strip() if isinstance(session.name, str) else ""
            # Some older sessions saved a serialized provider block as the title.
            if name.startswith("[{") and "'type'" in name:
                name = ""
            if not name:
                first_userMessage = next(
                    (
                        message_text(message.content).strip()
                        for message in messages
                        if message.type == "human"
                    ),
                    "",
                )
                name = first_userMessage or "New chat"

            name = " ".join(name.split())[:80]
            sessions.append(
                SessionSummary(
                    session_id=session_id,
                    name=name,
                    updated_at=datetime.fromtimestamp(
                        session_file.stat().st_mtime,
                        tz=timezone.utc,
                    ),
                    message_count=len(messages),
                    provider_id=session.provider_id,
                    model=session.model,
                )
            )
        except (OSError, ValueError, TypeError, json.JSONDecodeError) as exc:
            logger.warning("Skipping unreadable session file %s: %s", session_file, exc)

    return {"sessions": sessions, "total": len(sessions)}

from concurrent.futures import ThreadPoolExecutor

_PROVIDERS_CACHE = {"data": None, "timestamp": 0.0}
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
    if not refresh and _PROVIDERS_CACHE["data"] and (now - _PROVIDERS_CACHE["timestamp"] < CACHE_TTL):
        return _PROVIDERS_CACHE["data"]

    providers = provider_registry.get_all_providers()
    
    with ThreadPoolExecutor(max_workers=max(1, len(providers))) as executor:
        provider_list = list(executor.map(_fetch_provider_dict, providers))

    response = {
        "providers": provider_list,
        "default_provider_id": st.provider,
        "default_model": st.model,
    }
    _PROVIDERS_CACHE["data"] = response
    _PROVIDERS_CACHE["timestamp"] = now
    return response


@app.post("/v1/create_agent", response_model=AgentResponse, status_code=201)
def create_agent_route(data: CreateAgentBody):
    """Create and persist an agent from a JSON object; return its saved details."""
    spec = _require_provider(data.provider)
    if not spec.is_configured():
        raise HTTPException(status_code=409, detail=f"{spec.name} is not configured")
    _validate_model(spec, data.model)
    available_tools = {tool.name for tool in registry.all()}
    unknown = [name for name in data.tools or [] if name not in available_tools]
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unknown tools: {', '.join(unknown)}")
    try:
        # Serialize read/append/write across requests handled by this process.
        with _AGENT_CREATION_LOCK:
            agent = build_agent(**data.model_dump())
    except (OSError, ValueError) as exc:
        logger.exception("Could not create agent")
        raise HTTPException(status_code=500, detail="Agent could not be created or saved") from exc
    return _agent_response(agent)


def _agent_response(agent: AIAgent) -> dict:
    return {
        "id": agent.id,
        "name": agent.name,
        "title": agent.title,
        "provider": agent.provider.id,
        "model": agent.provider.model_id,
        "tools": [tool.name for tool in agent.tools.all()],
        "system_prompt": agent.system_prompt,
        "description": agent.description,
        "reasoning_effort": agent.reasoning_effort,
    }


@app.get("/v1/load_agents", response_model=list[AgentResponse])
def load_agents_route():
    """Load and return all saved agents."""
    try:
        with _AGENT_CREATION_LOCK:
            agents = load_agents()
        return [_agent_response(agent) for agent in agents]
    except (OSError, ValueError, KeyError, TypeError) as exc:
        logger.exception("Could not load agents")
        raise HTTPException(status_code=500, detail="Agents could not be loaded") from exc
