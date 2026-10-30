import os
from pathlib import Path
from uuid import UUID, uuid4
import json
import logging
from datetime import datetime, timezone
from typing import Type
import time

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from config import Settings as st
from myhernes.core.agent import AIAgent, text_of
from myhernes.providers.base import ChatProvider
from myhernes.providers.registry import provider_registry

from myhernes.session import ChatSession, create_session, load_session
from myhernes.tools.utils.registry import ToolRegistry
from myhernes.tools.web import WebSearchTool
from fastapi.responses import StreamingResponse
from myhernes.tools.utils.registry import registry

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

logger = logging.getLogger(__name__)
SESSION_DIRECTORY = Path(st.sessions_dir)


class MessageBody(BaseModel):
    # Automatically generates a UUID string on the backend if not provided
    id: str = Field(default_factory=lambda: str(uuid4()))
    text: str = Field(min_length=1)
    session_id: UUID | None = None
    provider_id: str
    model_id: str
    thinking_effort: str | None = None
    previous_msg_id: str | None = None
    next_msg_id: str | None = None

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

class SessionListResponse(BaseModel):
    sessions: list[SessionSummary]
    total: int


def _session_path(session_id: UUID) -> Path:
    return SESSION_DIRECTORY / f"{session_id}.json"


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
    session.save_session()
    try:
        return provider_registry.get(provider_id, model_id)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/v1/completion")
def get_agent_reply(data: MessageBody):
    if data.session_id is None:
        session = create_session()
    else:
        if not _session_path(data.session_id).is_file():
            raise HTTPException(status_code=404, detail="Session not found")
        session = load_session(str(data.session_id))

    provider = _select_model(session, data.provider_id, data.model_id)
    
    agent = AIAgent(provider, registry, st.system_prompt)
    agent_reply = agent.call(data.text, session)

    return {
        "id": str(uuid4()),          
        "user_message_id": data.id,  
        "session_id": session.id,
        "content": text_of(agent_reply.content).strip(),
        "provider_id": session.provider_id,
        "model": session.model,
        "usage_metadata": getattr(agent_reply, "usage_metadata", None),
        "type": "ai",
        "reply_to": data.id,
    }


@app.get("/v1/sessions/{session_id}")
def get_session_history(session_id: UUID):
    if not _session_path(session_id).is_file():
        raise HTTPException(status_code=404, detail="Session not found")

    session = load_session(str(session_id))
    ui_messages = []

    for idx, msg in enumerate(session.messages):
        if msg.type == "human":
            ui_messages.append({
                "id": getattr(msg, "id", None) or f"msg-{idx}",
                "role": "user",
                "content": text_of(msg.content),
            })
        elif msg.type == "ai":
            text = text_of(msg.content).strip()
            if text:
                ui_messages.append({
                    "id": getattr(msg, "id", None) or f"msg-{idx}",
                    "role": "assistant",
                    "content": text,
                })

    return {
        "session_id": session.id,
        "name": session.name,
        "provider_id": session.provider_id,
        "model": session.model,
        "messages": ui_messages,
    }


@app.post("/v1/completion/stream")
async def StreamAgentReply(data: MessageBody):
    if data.session_id is None:
        session = create_session()
    else:
        if not _session_path(data.session_id).is_file():
            raise HTTPException(status_code=404, detail="Session not found")
        session = load_session(str(data.session_id))
        
    provider = _select_model(session, data.provider_id, data.model_id)
    agent = AIAgent(provider, registry, st.system_prompt)
    
    def event_generator():
        yield f"data: {json.dumps({'type': 'session', 'session_id': str(session.id)})}\n\n"
        try:
            for event in agent.call_evnets(data.text, session):
                payload = event.to_dict()
                if event.type == "text_delta":
                    payload["type"] = "text"
                yield f"data: {json.dumps(payload)}\n\n"
        except Exception as exc:
            logger.exception("stream failed")
            yield f"data: {json.dumps({'type': 'error', 'message': str(exc)})}\n\n"
        yield "data: [DONE]\n\n"
    
    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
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
            messages = [
                message
                for message in session.messages
                if getattr(message, "type", None) in {"human", "ai"}
                and text_of(message.content).strip()
            ]

            name = session.name.strip() if isinstance(session.name, str) else ""
            # Some older sessions saved a serialized provider block as the title.
            if name.startswith("[{") and "'type'" in name:
                name = ""
            if not name:
                first_user_message = next(
                    (
                        text_of(message.content).strip()
                        for message in messages
                        if message.type == "human"
                    ),
                    "",
                )
                name = first_user_message or "New chat"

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
    models = provider.get_available_models() if configured else []
    elapsed = (time.perf_counter() - t0) * 1000
    logger.info(f"Provider {provider.id} loaded in {elapsed:.1f}ms")
    return {
        "provider_id": provider.id,
        "name": provider.name,
        "configured": configured,
        "env_key": provider.env_key,
        "base_url": provider.base_url,
        "models": models,
    }

@app.get("/v1/providers")
def get_providers():
    now = time.time()
    if _PROVIDERS_CACHE["data"] and (now - _PROVIDERS_CACHE["timestamp"] < CACHE_TTL):
        return _PROVIDERS_CACHE["data"]

    providers = provider_registry.get_all_providers()
    
    with ThreadPoolExecutor(max_workers=len(providers)) as executor:
        provider_list = list(executor.map(_fetch_provider_dict, providers))

    response = {
        "providers": provider_list,
        "default_provider_id": st.provider,
        "default_model": st.model,
    }
    _PROVIDERS_CACHE["data"] = response
    _PROVIDERS_CACHE["timestamp"] = now
    return response


