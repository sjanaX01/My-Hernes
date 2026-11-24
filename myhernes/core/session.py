import json
import logging
import os
import threading
import uuid
from weakref import WeakValueDictionary
from datetime import datetime, timezone
from config import Settings as st
from langchain_core.messages import BaseMessage, SystemMessage, messages_to_dict, messages_from_dict

from myhernes.utils.chat_schema import chat_message_id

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
        self.model_override = False
        self.agent_id: str | None = None
        self.pending_turns: dict[str, str] = {}
        self.messages: list[BaseMessage] = [SystemMessage(content=st.system_prompt)]
        self.compacted_through = 0
        self.context_summary = ""
        self.branched_from: dict[str, str] | None = None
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
            "model_override": self.model_override,
            "agent_id": self.agent_id,
            "pending_turns": self.pending_turns,
            "messages": messages_to_dict(self.messages),
            "compaction": {"through": self.compacted_through, "summary": self.context_summary},
            "branched_from": self.branched_from,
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
            if self.compacted_through:
                self.compacted_through += 1

    @property
    def is_primary(self) -> bool:
        return self.agent_id is not None and self.id == primary_session_id(self.agent_id)

    def branch(self, message_id: str, agent_id: str) -> "ChatSession":
        matches = [index for index, message in enumerate(self.messages)
                   if message.type in {"human", "ai"} and chat_message_id(message, index) == message_id]
        if not matches:
            raise KeyError(message_id)
        if len(matches) > 1:
            raise ValueError("This message ID identifies multiple messages.")

        end = matches[0] + 1
        if self.messages[end - 1].type == "ai":
            # A displayed assistant message includes its tool results.
            while end < len(self.messages) and self.messages[end].type == "tool":
                end += 1

        branch = create_session()
        branch.agent_id = agent_id
        branch.provider_id, branch.model = self.provider_id, self.model
        branch.model_override = self.model_override
        branch.name = ("Branch of " + (self.name or "New chat"))[:80]
        branch.messages = [message.model_copy(deep=True) for message in self.messages[:end]]
        branch.branched_from = {"session_id": self.id, "message_id": message_id}
        if self.compacted_through <= end:
            branch.compacted_through = self.compacted_through
            branch.context_summary = self.context_summary
        branch.save_session()
        return branch


def primary_session_id(agent_id: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "myhernes:primary:" + agent_id))


def open_primary_session(agent_id: str, provider_id: str, model: str) -> ChatSession:
    session_id = primary_session_id(agent_id)
    with session_lock(session_id):
        session = load_session(session_id)
        if session is None:
            session = ChatSession(session_id)
            session.name = "Primary thread"
            session.agent_id = agent_id
            session.provider_id, session.model = provider_id, model
            session.save_session()
        elif session.agent_id != agent_id:
            raise ValueError("Primary thread has an invalid owner")
        return session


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
        with session_lock(session_id), open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
            modified = os.fstat(f.fileno()).st_mtime_ns
        if not isinstance(data, dict) or not isinstance(data.get("pending_turns", {}), dict):
            raise TypeError("Invalid chat session structure")
        session.name = data.get("name", "")
        session.provider_id = data.get("provider_id", st.provider)
        session.model = data.get("model", st.model)
        session.model_override = data.get("model_override", True)
        if not isinstance(session.model_override, bool):
            raise TypeError("Invalid model override flag")
        session.agent_id = data.get("agent_id")
        session.pending_turns = data.get("pending_turns", {})
        session.messages = messages_from_dict(data.get("messages", []))
        for message in session.messages:
            if message.type == "ai":
                message.response_metadata.setdefault("myhernes_replied_at_ns", modified)
        compaction = data.get("compaction", {})
        through, summary = compaction.get("through", 0), compaction.get("summary", "")
        if (not isinstance(through, int) or not 0 <= through <= len(session.messages)
                or not isinstance(summary, str) or bool(through) != bool(summary)):
            raise TypeError("Invalid context compaction")
        session.compacted_through, session.context_summary = through, summary
        session.branched_from = data.get("branched_from")
    except FileNotFoundError:
        return None
    except json.JSONDecodeError as exc:
        raise ValueError(f"Session file is corrupt: {path}") from exc
    except (AttributeError, KeyError, TypeError) as exc:
        raise ValueError(f"Session file has an invalid structure: {path}") from exc
    if session.agent_id is None:
        session.set_system_prompt(st.system_prompt)
    return session
