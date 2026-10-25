import os
from pathlib import Path
from uuid import UUID

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from config import Settings as st
from myhernes.core.agent import AIAgent, text_of
from myhernes.provider import ChatProvider
from myhernes.session import create_session, load_session
from myhernes.tools.utils.registry import ToolRegistry
from myhernes.tools.web_search import WebSearchTool


app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class MessageBody(BaseModel):
    message: str = Field(min_length=1)
    session_id: UUID | None = None


def _session_path(session_id: UUID) -> Path:
    return Path("./sessions") / f"{session_id}.json"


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

    provider = ChatProvider(st.provider, st.model, st.api_key)
    # Terminal approvals currently use input(), so keep that interactive tool
    # out of HTTP requests until approvals can be handled by the frontend.
    agent = AIAgent(provider, ToolRegistry([WebSearchTool()]))
    agent_reply = agent.turn(data.message, session)

    return {
        "session_id": session.id,
        "reply": text_of(agent_reply.content).strip(),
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
        "messages": ui_messages,
    }
