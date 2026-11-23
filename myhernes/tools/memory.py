from datetime import datetime, timezone
from pydantic import BaseModel, Field
from langchain_core.tools import BaseTool, ToolException
from langchain_core.tools.base import ArgsSchema

from myhernes.tools.utils.registry import registry
from myhernes.tools.utils.shell import truncate
from myhernes.tools.files import _PROJECT_ROOT, _safe

import logging
log = logging.getLogger(__name__)

_NOTES_PATH = _PROJECT_ROOT / ".agent" / "notes.md"


class MemoryInput(BaseModel):
    action: str = Field(default="append", description="'append' to add a note, 'read' to see all notes")
    note: str = Field(default="", description="Note text to append (required when action='append')")


class AgentMemoryTool(BaseTool):
    name: str = "memory"
    description: str = (
        "Persistent scratchpad that survives across turns and sessions, stored in "
        ".agent/notes.md. Use to record useful facts, decisions or gotchas you "
        "learned during work so you can recall them later. action='append' writes a "
        "timestamped note; action='read' returns all notes."
    )
    args_schema: ArgsSchema | None = MemoryInput

    def _run(self, action: str = "append", note: str = "") -> str:
        path = _safe(str(_NOTES_PATH), state_file=True)
        try:
            if action == "read":
                if not path.is_file():
                    return "(memory is empty)"
                return truncate(path.read_text(encoding="utf-8"), 6000)
            if action == "append":
                if not note.strip():
                    raise ToolException("Error: provide the note text to append.")
                path.parent.mkdir(parents=True, exist_ok=True)
                stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
                with path.open("a", encoding="utf-8") as f:
                    f.write(f"- [{stamp}] {note.strip()}\n")
                log.info("memory: appended note (%d chars)", len(note))
                return f"Noted ({len(note.strip())} chars). Total notes: see memory read."
            raise ToolException(f"Error: unknown action {action!r}; use 'append' or 'read'.")
        except OSError:
            raise ToolException("Could not access memory.") from None


registry.register(AgentMemoryTool())
