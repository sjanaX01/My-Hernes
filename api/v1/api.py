import os
from pathlib import Path
from uuid import UUID
import json
import logging
from datetime import datetime, timezone

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from config import Settings as st
from myhernes.core.agent import AIAgent, text_of
from myhernes.providers.registry import register
from myhernes.session import create_session, load_session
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
    message: str = Field(min_length=1)
    session_id: UUID | None = None
    provider_id: str | None = None
    model: str | None = None


class SessionSummary(BaseModel):
    session_id: UUID
    name: str
    updated_at: datetime
    message_count: int
    provider_id: str
    model: str


class SessionListResponse(BaseModel):
    sessions: list[SessionSummary]
    total: int


def _session_path(session_id: UUID) -> Path:
    return SESSION_DIRECTORY / f"{session_id}.json"


def _select_session_model(session, data: MessageBody):
    provider_id = data.provider_id or session.provider_id or st.provider
    model_name = data.model or session.model or st.model
    spec = get_provider_spec(provider_id)
    if spec is None:
        raise HTTPException(status_code=404, detail="Unknown provider")
    if not spec.is_configured():
        raise HTTPException(status_code=409, detail=f"{spec.name} is not configured")
    if not model_name.strip():
        raise HTTPException(status_code=422, detail="A model must be selected")
    session.provider_id = provider_id
    session.model = model_name
    session.save_session()
    return create_chat_provider(provider_id, model_name)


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

    provider = _select_session_model(session, data)
    # Terminal approvals currently use input(), so keep that interactive tool
    # out of HTTP requests until approvals can be handled by the frontend.
    agent = AIAgent(provider, registry, st.system_prompt)
    agent_reply = agent.turn(data.message, session)

    return {
        "session_id": session.id,
        "reply": text_of(agent_reply.content).strip(),
        "provider_id": session.provider_id,
        "model": session.model,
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
        
    provider = _select_session_model(session, data)
    agent = AIAgent(provider, registry, st.system_prompt)
    
    def event_generator():
        for text_chunk in agent.stream_turn(data.message, session):
            payload = json.dumps({"text": text_chunk})
            yield f"data: {payload}\n\n"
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


@app.get("/v1/providers")
def get_providers():
    return {
        "providers": list_providers(),
        "default_provider_id": st.provider,
        "default_model": st.model,
    }


@app.get("/v1/providers/{provider_id}/models")
def get_provider_models(provider_id: str):
    spec = get_provider_spec(provider_id)
    if spec is None:
        raise HTTPException(status_code=404, detail="Unknown provider")
    if not spec.is_configured():
        raise HTTPException(status_code=409, detail=f"{spec.name} is not configured")
    try:
        return {"provider_id": provider_id, "models": FetchModels(provider_id)}
    except Exception as exc:
        logger.warning("Model listing failed for provider %s: %s", provider_id, exc)
        raise HTTPException(status_code=502, detail=f"Could not load models for {spec.name}") from exc
