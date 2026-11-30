from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from hashlib import sha256
from myhernes.config import option
import stat
from pathlib import Path
from typing import TYPE_CHECKING, Iterator
from uuid import UUID

from langchain_core.tools import ToolException

if TYPE_CHECKING:
    from langchain_core.messages import BaseMessage
    from myhernes.providers.base import ChatProvider


@dataclass
class ToolContext:
    agent_id: str
    session_id: str
    provider: "ChatProvider"
    reasoning_effort: str
    workspace: AgentWorkspace | None = None
    history: tuple["BaseMessage", ...] = ()
    _delegated_tasks_left: int = field(default=3, init=False, repr=False)

    def reserve_delegated_tasks(self, count: int) -> bool:
        if not 0 < count <= self._delegated_tasks_left:
            return False
        self._delegated_tasks_left -= count
        return True


_current_context: ContextVar[ToolContext | None] = ContextVar("tool_context", default=None)


@contextmanager
def tool_context(context: ToolContext) -> Iterator[None]:
    token = _current_context.set(context)
    try:
        yield
    finally:
        _current_context.reset(token)


def current_tool_context() -> ToolContext | None:
    return _current_context.get()


def require_tool_context() -> ToolContext:
    context = _current_context.get()
    if context is None:
        raise ToolException("This tool requires an active agent conversation.")
    return context


def tool_data_root() -> Path:
    override = option("MYHERNES_TOOL_DATA_DIR")
    return Path(override).expanduser() if override else Path.home() / ".myhernes" / "tool-data"


@dataclass(frozen=True)
class AgentWorkspace:
    agent_id: str
    allow_shared: bool = False
    project_id: str | None = None

    def root(self, *, shared: bool = False) -> Path:
        if shared and not self.allow_shared:
            raise PermissionError("Shared workspace access is disabled.")
        digest = sha256(self.agent_id.encode("utf-8")).hexdigest()
        path = tool_data_root().resolve()
        if shared:
            segments = ("workspaces", "shared")
        elif self.project_id is not None:
            identifier = UUID(self.project_id).hex
            segments = ("workspaces", "projects", digest, identifier)
        else:
            segments = ("workspaces", "agents", digest)
        # The configured data root is host-owned. Refuse links in managed
        # subdirectories so a substituted workspace cannot point at other data.
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
        for segment in segments:
            path /= segment
            path.mkdir(mode=0o700, exist_ok=True)
            info = path.lstat()
            if (not stat.S_ISDIR(info.st_mode)
                    or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
                raise PermissionError("Workspace directory is restricted.")
        return path
