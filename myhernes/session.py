import json
import logging
import os
import threading
import uuid
from weakref import WeakValueDictionary
from datetime import datetime, timezone
from config import Settings as st
from langchain_core.messages import BaseMessage, SystemMessage, messages_to_dict, messages_from_dict

log = logging.getLogger(__name__)

def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# File-write locks are short-lived and stay on the thread doing the write.
_SESSION_LOCKS = WeakValueDictionary()
_SESSION_TURN_LOCKS = WeakValueDictionary()
_LOCKS_GUARD = threading.Lock()


def session_lock(session_id: str) -> threading.RLock:
    with _LOCKS_GUARD:
        lock = _SESSION_LOCKS.get(session_id)
        if lock is None:
            lock = _SESSION_LOCKS[session_id] = threading.RLock()
        return lock


def session_turn_lock(session_id: str) -> threading.Lock:
    """Serialize API turns, including streams resumed on another worker thread.

    A primitive Lock permits release from a different thread. Keep it separate
    from save_session's RLock so saving inside a turn never reacquires it.
    """
    with _LOCKS_GUARD:
        lock = _SESSION_TURN_LOCKS.get(session_id)
        if lock is None:
            lock = _SESSION_TURN_LOCKS[session_id] = threading.Lock()
        return lock


class ChatSession:
    def __init__(self, session_id: str):
        self.id = session_id
        self.name: str | None = ""
        self.provider_id = st.provider
        self.model = st.model
        self.agent_id: str | None = None
        self.pending_turns: dict[str, str] = {}
        self.messages: list[BaseMessage] = [SystemMessage(content=st.system_prompt)]
        self.storage_dir = st.sessions_dir
        self._initialization()

    def _initialization(self):
        os.makedirs(self.storage_dir, exist_ok=True)

    def save_session(self):
        data = {
            "id": self.id,
            "name": self.name,
            "provider_id": self.provider_id,
            "model": self.model,
            "agent_id": self.agent_id,
            "pending_turns": self.pending_turns,
            "messages": messages_to_dict(self.messages)
        }
        path = os.path.join(self.storage_dir, f"{self.id}.json")
        tmp_path = f"{path}.{uuid.uuid4().hex}.tmp"
        with session_lock(self.id):
            # Atomic write: a crash mid-write can corrupt the target file, but
            # never the session itself — os.replace is all-or-nothing.
            try:
                with open(tmp_path, "w", encoding="utf-8") as f:
                    json.dump(data, f)
                    f.flush()
                    os.fsync(f.fileno())
                os.replace(tmp_path, path)
            except BaseException:
                if os.path.exists(tmp_path):
                    try:
                        os.remove(tmp_path)
                    except OSError:
                        pass
                raise

    def rename_session(self, session_name: str):
        self.name = session_name

    def set_system_prompt(self, prompt: str) -> None:
        message = SystemMessage(content=prompt)
        if self.messages and isinstance(self.messages[0], SystemMessage):
            self.messages[0] = message
        else:
            self.messages.insert(0, message)


def create_session() -> ChatSession:
    session_id = str(uuid.uuid4())
    session = ChatSession(session_id)
    session.name = None
    return session


def load_session(session_id: str) -> ChatSession | None:
    """Load a stored session, or None if it does not exist.

    Raises ValueError when the file exists but cannot be parsed — callers must
    surface that instead of silently starting an empty chat over real history.
    """
    path = os.path.join(st.sessions_dir, f"{session_id}.json")
    if not os.path.isfile(path):
        return None

    session = ChatSession(session_id)
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, dict) or not isinstance(data.get("pending_turns", {}), dict):
            raise TypeError("Invalid chat session structure")
        session.name = data.get("name", "")
        session.provider_id = data.get("provider_id", st.provider)
        session.model = data.get("model", st.model)
        session.agent_id = data.get("agent_id")
        session.pending_turns = data.get("pending_turns", {})
        session.messages = messages_from_dict(data.get("messages", []))
    except FileNotFoundError:
        return None
    except json.JSONDecodeError as exc:
        raise ValueError(f"Session file is corrupt: {path}") from exc
    except (KeyError, TypeError) as exc:
        raise ValueError(f"Session file has an invalid structure: {path}") from exc
    if session.agent_id is None:
        session.set_system_prompt(st.system_prompt)
    return session
