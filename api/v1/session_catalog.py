"""Rebuildable metadata index for chat search, sorting and pagination."""
import json
import logging
import sqlite3
import threading
from contextlib import closing
from datetime import datetime, timezone
from uuid import UUID

from myhernes.core.session import load_session, primary_session_id
from myhernes.utils.chat_schema import message_text

_log = logging.getLogger(__name__)
_lock = threading.Lock()


def _summary(session):
    messages = [message for message in session.messages if message.type in {"human", "ai"}
                and (message_text(message.content).strip() or message.response_metadata.get("user_parts"))]
    name = session.name.strip() if isinstance(session.name, str) else ""
    if not name or (name.startswith("[{") and "'type'" in name):
        name = next((message_text(m.content).strip() for m in messages if m.type == "human"), "") or "New chat"
    last_reply, replied_at = None, None
    for message in reversed(messages):
        if message.type == "ai" and (content := message_text(message.content).strip()):
            last_reply = " ".join(content[:500].split())
            last_reply = last_reply[:179] + "…" if len(last_reply) > 180 or len(content) > 500 else last_reply
            replied_at = message.response_metadata.get("myhernes_replied_at_ns")
            break
    return (" ".join(name.split())[:80], len(messages), session.provider_id, session.model, session.agent_id,
            last_reply, replied_at)


def _sync(db, directory):
    # This index is rebuilt from saved transcripts when its schema changes.
    if db.execute("PRAGMA user_version").fetchone()[0] == 0:
        db.execute("DROP TABLE IF EXISTS summary")
        db.execute("PRAGMA user_version = 1")
    db.execute("""CREATE TABLE IF NOT EXISTS summary (
        id TEXT PRIMARY KEY, modified INTEGER NOT NULL, size INTEGER NOT NULL,
        name TEXT, messages INTEGER, provider TEXT, model TEXT, agent TEXT,
        last_reply TEXT, replied_at INTEGER)""")
    existing = {row[0]: row[1:] for row in db.execute("SELECT id, modified, size FROM summary")}
    for path in directory.glob("*.json"):
        try:
            identifier = str(UUID(path.stem))
            if identifier != path.stem:
                continue
            stat = path.stat()
        except (ValueError, OSError):
            continue
        stamp = (stat.st_mtime_ns, stat.st_size)
        if tuple(existing.pop(identifier, ())) == stamp:
            continue
        try:
            session = load_session(identifier)
            if session is None:
                db.execute("DELETE FROM summary WHERE id=?", (identifier,))
                continue
            summary = _summary(session)
        except (OSError, ValueError, TypeError, KeyError, AttributeError, json.JSONDecodeError):
            _log.warning("Skipping unreadable session %s", identifier)
            summary = (None,) * 7
        db.execute("INSERT OR REPLACE INTO summary VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                   (identifier, *stamp, *summary))
    db.executemany("DELETE FROM summary WHERE id=?", [(identifier,) for identifier in existing])


def list_sessions(directory, limit, offset, q, agent_id, sort, built_in_id=None):
    if not directory.is_dir():
        return {"sessions": [], "total": 0}
    with _lock, closing(sqlite3.connect(directory / ".catalog.sqlite3", timeout=8)) as db, db:
        _sync(db, directory)
        where = ["name IS NOT NULL"]
        args = []
        if q:
            where.append("instr(lower(name), lower(?)) > 0")
            args.append(q.strip())
        if agent_id == "default":
            where.append("agent IS NULL")
        elif agent_id:
            where.append("(agent = ? OR agent IS NULL)" if agent_id == built_in_id else "agent = ?")
            args.append(agent_id)
        condition = " AND ".join(where)
        order = {"recent": "modified DESC", "oldest": "modified ASC", "name": "name COLLATE NOCASE"}[sort]
        total = db.execute(f"SELECT COUNT(*) FROM summary WHERE {condition}", args).fetchone()[0]
        rows = db.execute(f"""SELECT id, name, modified, messages, provider, model, agent, last_reply, replied_at FROM summary
                          WHERE {condition} ORDER BY {order}, id LIMIT ? OFFSET ?""", (*args, limit, offset))
        sessions = [
            {"session_id": i, "name": name, "updated_at": datetime.fromtimestamp(ts / 1e9, timezone.utc),
             "message_count": count, "provider_id": provider, "model": model, "agent_id": agent,
             "is_primary": agent is not None and i == primary_session_id(agent), "last_reply": reply,
             "last_reply_at": datetime.fromtimestamp((replied_at or ts) / 1e9, timezone.utc) if reply else None}
            for i, name, ts, count, provider, model, agent, reply, replied_at in rows
        ]
    return {"sessions": sessions, "total": total}
