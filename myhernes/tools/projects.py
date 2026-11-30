"""Give an agent named, independent project workspaces."""

from contextlib import closing, contextmanager
from dataclasses import replace
import json
import sqlite3
from uuid import uuid4

from langchain_core.tools import BaseTool, ToolException
from pydantic import BaseModel, ConfigDict, Field

from myhernes.tools.utils.context import AgentWorkspace, require_tool_context, tool_data_root
from myhernes.tools.utils.registry import registry


@contextmanager
def _database():
    root = tool_data_root()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with closing(sqlite3.connect(root / "projects.sqlite3")) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY, agent TEXT NOT NULL, name TEXT NOT NULL, key TEXT NOT NULL, UNIQUE (agent, key)
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS chat_projects (
            agent TEXT NOT NULL, session TEXT NOT NULL, project TEXT NOT NULL, PRIMARY KEY (agent, session)
        )""")
        yield db


def project_workspace(workspace: AgentWorkspace, session_id: str) -> AgentWorkspace:
    if not (tool_data_root() / "projects.sqlite3").is_file():
        return workspace
    with _database() as db:
        row = db.execute("SELECT project FROM chat_projects WHERE agent=? AND session=?",
                         (workspace.agent_id, session_id)).fetchone()
    return replace(workspace, project_id=row["project"]) if row else workspace


class ProjectInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CreateInput(ProjectInput):
    name: str = Field(min_length=1, max_length=80, description="Name of the new private project workspace.")


class SwitchInput(ProjectInput):
    project: str = Field(min_length=1, max_length=80, description="Project name or ID. Use 'default' for the agent's original workspace.")


class ProjectTool(BaseTool):
    operation: str

    def _run(self, **args) -> str:
        context = require_tool_context()
        workspace = context.workspace
        if workspace is None:
            raise ToolException("A private workspace is required.")
        with _database() as db:
            if self.operation == "list":
                rows = db.execute("SELECT id, name FROM projects WHERE agent=? ORDER BY key LIMIT 50", (context.agent_id,))
                return json.dumps({"active_project": workspace.project_id, "projects": [dict(row) for row in rows]})
            if self.operation == "create":
                name = args["name"].strip()
                if not name or name.casefold() == "default":
                    raise ToolException("Provide a project name other than 'default'.")
                identifier = uuid4().hex
                try:
                    db.execute("INSERT INTO projects VALUES (?, ?, ?, ?)", (identifier, context.agent_id, name, name.casefold()))
                except sqlite3.IntegrityError:
                    raise ToolException("This agent already has a project with that name.") from None
            elif args["project"].strip().casefold() == "default":
                identifier, name = None, "default"
            else:
                query = args["project"].strip()
                row = db.execute("SELECT id, name FROM projects WHERE agent=? AND (key=? OR id=?)",
                                 (context.agent_id, query.casefold(), query)).fetchone()
                if row is None:
                    raise ToolException("No project in this agent matches that name or ID.")
                identifier, name = row["id"], row["name"]
            selected = replace(workspace, project_id=identifier)
            selected.root()
            if identifier is None:
                db.execute("DELETE FROM chat_projects WHERE agent=? AND session=?", (context.agent_id, context.session_id))
            else:
                db.execute("INSERT INTO chat_projects VALUES (?, ?, ?) ON CONFLICT(agent, session) DO UPDATE SET project=excluded.project",
                           (context.agent_id, context.session_id, identifier))
        context.workspace = selected
        return json.dumps({"project": name, "project_id": identifier})


for operation, schema, description in (
    ("list", ProjectInput, "List this agent's named workspaces and the active project for this chat."),
    ("create", CreateInput, "Create a private project workspace and switch the current chat to it."),
    ("switch", SwitchInput, "Switch this chat's file tools to an existing project or to the default workspace."),
):
    registry.register(ProjectTool(name=f"project_{operation}", operation=operation, args_schema=schema, description=description))
