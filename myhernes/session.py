import json
import logging
import os
import uuid
from datetime import datetime, timezone
from dataclasses import dataclass
from config import Settings as st
from langchain_core.messages import BaseMessage, SystemMessage, HumanMessage, messages_to_dict, messages_from_dict

log = logging.getLogger(__name__)

def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class ChatSession:
    def __init__(self, session_id: str):
        self.id = session_id
        self.name: str | None = ""
        self.provider_id = st.provider
        self.model = st.model
        self.messages: list[BaseMessage] = [SystemMessage(content=st.system_prompt)]
        self.storage_dir = st.sessions_dir
        self._initializtion()

    def _initializtion(self):
        os.makedirs(self.storage_dir, exist_ok=True)

    def save_session(self):
        data = {
            "id": self.id,
            "name": self.name,
            "provider_id": self.provider_id,
            "model": self.model,
            "messages": messages_to_dict(self.messages)
        }
        with open(os.path.join(self.storage_dir, f"{self.id}.json"), "w") as f:
            json.dump(data, f)

    def rename_session(self, session_name:str):
        self.name = session_name


def create_session() -> ChatSession:
    session_id = str(uuid.uuid4())
    session = ChatSession(session_id)
    session.name = None
    return session

def load_session(session_id: str) -> ChatSession:
    session = ChatSession(session_id)
    try:
        with open(os.path.join(session.storage_dir, f"{session_id}.json"), "r") as f:
            data = json.load(f)
            session.name = data.get("name", "")
            session.provider_id = data.get("provider_id", st.provider)
            session.model = data.get("model", st.model)
            session.messages = messages_from_dict(data.get("messages", []))
            if session.messages and isinstance(session.messages[0], SystemMessage):
                session.messages[0] = SystemMessage(content=st.system_prompt)
            else:
                session.messages.insert(0, SystemMessage(content=st.system_prompt))
    except FileNotFoundError:
        pass
    return session
