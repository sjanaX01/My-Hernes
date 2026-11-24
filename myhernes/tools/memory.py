"""Private cross-conversation memory and the agent tool that manages it."""

import sqlite3
from contextlib import closing, contextmanager
from typing import Annotated, Literal
from uuid import uuid4

from langchain_core.tools import BaseTool, ToolException
from pydantic import BaseModel, Field, StringConstraints

from myhernes.tools.utils.context import require_tool_context, tool_data_root
from myhernes.tools.utils.registry import registry


MAX_NOTES_PER_AGENT = 500
MAX_PAGE_SIZE = 8
DEFAULT_PAGE_SIZE = 5

MemoryAction = Literal["append", "read", "search", "edit", "forget"]
MemoryInclusion = Literal["searchable", "essential"]
NoteText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1200)]
SearchText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=250)]
NoteId = Annotated[str, StringConstraints(strip_whitespace=True, max_length=32)]


class MemoryNote(BaseModel):
    note_id: str
    note: str
    created_at: str
    inclusion: MemoryInclusion


class MemoryInput(BaseModel):
    action: MemoryAction = Field(default="append", description="Append, read, search, edit, or forget a note.")
    note: NoteText = Field(default="", description="Note text for append or edit.")
    query: SearchText = Field(default="", description="Words or phrase to look for with search.")
    note_id: NoteId = Field(default="", description="Exact note ID for edit or forget.")
    limit: int = Field(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE)
    offset: int = Field(default=0, ge=0, le=MAX_NOTES_PER_AGENT)


@contextmanager
def _memory_db(*, create: bool = False):
    path = tool_data_root() / "memory.sqlite3"
    if not create and not path.exists():
        yield None
        return
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        # Check and migrate under one writer lock, including on concurrent startup.
        if "inclusion" not in {column[1] for column in db.execute("PRAGMA table_info(notes)")}:
            db.execute("BEGIN IMMEDIATE")
            db.execute("""
                CREATE TABLE IF NOT EXISTS notes (
                    note_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, note TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    inclusion TEXT NOT NULL DEFAULT 'searchable'
                )
            """)
            if "inclusion" not in {column[1] for column in db.execute("PRAGMA table_info(notes)")}:
                db.execute("ALTER TABLE notes ADD COLUMN inclusion TEXT NOT NULL DEFAULT 'searchable'")
            db.execute("CREATE INDEX IF NOT EXISTS notes_by_agent ON notes(agent_id)")
            db.commit()
        db.create_function("casefold", 1, str.casefold, deterministic=True)
        db.row_factory = sqlite3.Row
        yield db


def list_memory(
    agent_id: str, query: str = "", limit: int = DEFAULT_PAGE_SIZE, offset: int = 0,
    *, inclusion: MemoryInclusion | None = None,
) -> tuple[list[MemoryNote], int | None]:
    with _memory_db() as db:
        if db is None:
            return [], None
        folded = query.casefold()
        rows = db.execute("""
            SELECT note_id, note, created_at, inclusion
            FROM notes
            WHERE agent_id = ? AND (? = '' OR instr(casefold(note), ?) > 0)
                AND (? IS NULL OR inclusion = ?)
            ORDER BY rowid DESC LIMIT ? OFFSET ?
        """, (agent_id, folded, folded, inclusion, inclusion, limit + 1, offset)).fetchall()
    return [MemoryNote(**dict(row)) for row in rows[:limit]], offset + limit if len(rows) > limit else None


def add_memory(agent_id: str, note: str, inclusion: MemoryInclusion = "searchable") -> MemoryNote:
    with _memory_db(create=True) as db:
        row = db.execute("""
            INSERT INTO notes (note_id, agent_id, note, inclusion)
            SELECT ?, ?, ?, ?
            WHERE (SELECT COUNT(*) FROM notes WHERE agent_id = ?) < ?
            RETURNING note_id, note, created_at, inclusion
        """, (uuid4().hex, agent_id, note, inclusion, agent_id, MAX_NOTES_PER_AGENT)).fetchone()
        if row is None:
            raise OverflowError("Memory is full. Forget a note before appending another.")
        return MemoryNote(**dict(row))


def edit_memory(
    agent_id: str, note_id: str, note: str, inclusion: MemoryInclusion | None = None,
) -> MemoryNote | None:
    with _memory_db() as db:
        if db is None:
            return None
        row = db.execute("""
            UPDATE notes SET note = ?, inclusion = COALESCE(?, inclusion)
            WHERE agent_id = ? AND note_id = ?
            RETURNING note_id, note, created_at, inclusion
        """, (note, inclusion, agent_id, note_id)).fetchone()
        return MemoryNote(**dict(row)) if row else None


def forget_memory(agent_id: str, note_id: str) -> bool:
    with _memory_db() as db:
        return db is not None and bool(db.execute(
            "DELETE FROM notes WHERE agent_id = ? AND note_id = ?", (agent_id, note_id),
        ).rowcount)


def essential_memory(agent_id: str) -> list[str]:
    notes, _ = list_memory(agent_id, limit=MAX_PAGE_SIZE, inclusion="essential")
    return [note.note for note in notes]


class AgentMemoryTool(BaseTool):
    name: str = "memory"
    description: str = (
        "Keep private notes for this agent across conversations. Save useful facts, "
        "preferences, or decisions. Leave credentials out. Read or search notes with "
        "limit and offset. Edit or forget a note by ID when the user asks."
    )
    args_schema: type[BaseModel] = MemoryInput

    def _run(
        self, action: MemoryAction = "append", note: str = "", query: str = "",
        note_id: str = "", limit: int = DEFAULT_PAGE_SIZE, offset: int = 0,
    ) -> str:
        agent_id = require_tool_context().agent_id
        if action in {"append", "edit"} and not note:
            raise ToolException(f"Provide the note text to {action}.")
        if action == "search" and not query:
            raise ToolException("Provide a search query.")
        if action in {"edit", "forget"} and not note_id:
            raise ToolException(f"Provide the note ID to {action}.")

        try:
            if action == "append":
                return f"Saved note {add_memory(agent_id, note).note_id}."
            if action == "edit":
                if edit_memory(agent_id, note_id, note) is None:
                    raise ToolException("No memory note with that ID.")
                return f"Updated note {note_id}."
            if action == "forget":
                if not forget_memory(agent_id, note_id):
                    raise ToolException("No memory note with that ID.")
                return f"Forgot note {note_id}."
            notes, next_offset = list_memory(agent_id, query if action == "search" else "", limit, offset)
        except OverflowError as exc:
            raise ToolException(str(exc)) from None
        except (OSError, sqlite3.Error):
            raise ToolException("Could not access agent memory.") from None

        if not notes:
            return "(no matching memory notes)" if query else "(no memory notes on this page)"
        results = [f"- {item.note_id} ({item.created_at} UTC): {item.note}" for item in notes]
        if next_offset is not None:
            results.append(f"More notes available. Use offset={next_offset}.")
        return "\n".join(results)


registry.register(AgentMemoryTool())
