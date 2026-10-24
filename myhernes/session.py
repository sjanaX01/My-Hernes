from datetime import datetime, timezone
import os
import uuid
from langchain_core.messages import BaseMessage, SystemMessage, HumanMessage, messages_to_dict, messages_from_dict
import json

import logging
log = logging.getLogger(__name__)
   
def _now() -> str:
    return datetime.now(timezone.utc).isoformat()

class ChatSession:
    def __init__(self, session_id: str):
        self.id = session_id
        self.name = ""
        self.messages: list[BaseMessage] = [
                        SystemMessage(content="You are a helpful assistant.")
                    ]
        self.storage_dir = "./sessions"
        self._initializtion()
        
    def _initializtion(self):
        os.makedirs(self.storage_dir, exist_ok=True)
    
    def save_session(self):
        data = {
            "id": self.id,
            "name": self.name,
            "messages": messages_to_dict(self.messages)
        }
        with open(os.path.join(self.storage_dir, f"{self.id}.json"), "w") as f:
            json.dump(data, f)
    


def create_session() -> ChatSession:
    session_id = str(uuid.uuid4())
    session = ChatSession(session_id)
    session.name = f"Session {session_id}"
    return session

def load_session(session_id: str) -> ChatSession:
    session = ChatSession(session_id)
    try:
        with open(os.path.join(session.storage_dir, f"{session_id}.json"), "r") as f:
            data = json.load(f)
            session.name = data.get("name", "")
            session.messages = messages_from_dict(data.get("messages", []))
    except FileNotFoundError:
        pass
    return session
