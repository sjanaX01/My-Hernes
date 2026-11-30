"""Keep a persistent task board for each MyHernes agent."""

from contextlib import closing
import json
import sqlite3
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

from langchain_core.tools import BaseTool, ToolException
from pydantic import BaseModel, ConfigDict, Field

from myhernes.tools.files import _safe
from myhernes.tools.utils.context import require_tool_context, tool_data_root
from myhernes.tools.utils.registry import registry


class BoardInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ListInput(BoardInput):
    status: Literal["open", "blocked", "done"] | None = None


class CreateInput(BoardInput):
    title: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=2000)


class TaskInput(BoardInput):
    task_id: str = Field(pattern=r"^[a-f0-9]{32}$")


class NoteInput(TaskInput):
    note: str = Field(min_length=1, max_length=2000)


class LinkInput(TaskInput):
    related_task_id: str = Field(pattern=r"^[a-f0-9]{32}$")


class AttachmentInput(TaskInput):
    path: str = Field(min_length=1, max_length=1000, description="Path to a file in this agent's workspace.")


class UrlInput(TaskInput):
    url: str = Field(min_length=1, max_length=1000)


_STATUS = {"complete": "done", "block": "blocked", "unblock": "open"}


class BoardTool(BaseTool):
    operation: str

    def _run(self, **args) -> str:
        agent = require_tool_context().agent_id
        root = tool_data_root()
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            with closing(sqlite3.connect(root / "task-board.sqlite3")) as db, db:
                db.row_factory = sqlite3.Row
                db.execute("""CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY, agent TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
                    status TEXT NOT NULL, updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
                db.execute("""CREATE TABLE IF NOT EXISTS task_activity (
                    task TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL,
                    created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")
                result = self._apply(db, agent, args)
        except (OSError, sqlite3.Error):
            raise ToolException("Could not access the agent's task board.") from None
        return json.dumps(result, ensure_ascii=False)

    def _apply(self, db, agent, args):
        operation = self.operation
        if operation == "list":
            status = args.get("status")
            rows = db.execute("SELECT id, title, status, updated FROM tasks WHERE agent=? AND (? IS NULL OR status=?) "
                              "ORDER BY updated DESC, rowid DESC LIMIT 30", (agent, status, status))
            return {"tasks": [dict(row) for row in rows]}
        if operation == "create":
            title = args["title"].strip()
            if not title:
                raise ToolException("Provide a task title.")
            task_id = uuid4().hex
            db.execute("INSERT INTO tasks (id, agent, title, description, status) VALUES (?, ?, ?, ?, 'open')",
                       (task_id, agent, title, args.get("description", "")))
            return {"task_id": task_id, "status": "open"}

        task_id = args["task_id"]
        task = db.execute("SELECT id, title, description, status, updated FROM tasks WHERE id=? AND agent=?",
                          (task_id, agent)).fetchone()
        if task is None:
            raise ToolException("No task on this agent's board has that ID.")
        if operation in {"show", "attachments"}:
            rows = db.execute("SELECT kind, value, created FROM task_activity WHERE task=? "
                              "AND (? OR kind IN ('file', 'url')) ORDER BY rowid DESC LIMIT 20",
                              (task_id, operation == "show"))
            return {**dict(task), "activity": [dict(row) for row in rows]}
        status = _STATUS.get(operation, task["status"])
        if operation in {"comment", "block", "complete"} and args.get("note"):
            db.execute("INSERT INTO task_activity (task, kind, value) VALUES (?, 'note', ?)", (task_id, args["note"]))
        if operation == "link":
            target = args["related_task_id"]
            if target == task_id or not db.execute("SELECT 1 FROM tasks WHERE id=? AND agent=?", (target, agent)).fetchone():
                raise ToolException("Link to another task on this agent's board.")
            db.execute("INSERT INTO task_activity (task, kind, value) VALUES (?, 'link', ?)", (task_id, target))
        if operation == "attach":
            try:
                path = _safe(args["path"])
                if not path.is_file():
                    raise ToolException("Provide a workspace file that exists.")
            except OSError:
                raise ToolException("The file path is restricted.") from None
            db.execute("INSERT INTO task_activity (task, kind, value) VALUES (?, 'file', ?)", (task_id, args["path"]))
        if operation == "attach_url":
            address = urlsplit(args["url"])
            if address.scheme not in {"http", "https"} or not address.hostname or address.username is not None:
                raise ToolException("Provide an HTTP(S) link without embedded credentials.")
            db.execute("INSERT INTO task_activity (task, kind, value) VALUES (?, 'url', ?)", (task_id, args["url"]))
        db.execute("UPDATE tasks SET status=?, updated=CURRENT_TIMESTAMP WHERE id=? AND agent=?", (status, task_id, agent))
        return {"task_id": task_id, "status": status}


for operation, schema, description in (
    ("list", ListInput, "List tasks on this agent's board, optionally filtered by status."),
    ("create", CreateInput, "Create a task on the agent's board."),
    ("show", TaskInput, "Read a task and its recent comments, links, and attachments."),
    ("complete", NoteInput, "Mark a task done and record the result."),
    ("block", NoteInput, "Mark a task blocked and record why."),
    ("unblock", TaskInput, "Reopen a blocked task."),
    ("heartbeat", TaskInput, "Record activity on a task that is still in progress."),
    ("comment", NoteInput, "Add a comment to a task."),
    ("link", LinkInput, "Link two tasks on this agent's board."),
    ("attach", AttachmentInput, "Reference a workspace file on a task."),
    ("attach_url", UrlInput, "Add a URL reference to a task."),
    ("attachments", TaskInput, "List a task's workspace file and URL references."),
):
    registry.register(BoardTool(name=f"kanban_{operation}", operation=operation, args_schema=schema, description=description))
