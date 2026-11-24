import json
import sqlite3
from contextlib import closing
from typing import Annotated, Literal

from langchain_core.tools import BaseTool, ToolException
from langchain_core.tools.base import ArgsSchema
from pydantic import BaseModel, Field, StringConstraints, TypeAdapter

from myhernes.tools.utils.context import require_tool_context, tool_data_root
from myhernes.tools.utils.registry import registry


PlanStatus = Literal["pending", "in_progress", "completed"]
TaskText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]


class PlanItem(BaseModel):
    task: TaskText
    status: PlanStatus = "pending"


PlanItems = Annotated[list[PlanItem], Field(max_length=20)]
_PLAN_ITEMS = TypeAdapter(PlanItems)
_STATUS_MARKS = {"pending": "[ ]", "in_progress": "[~]", "completed": "[x]"}


class PlanInput(BaseModel):
    action: Literal["read", "update"] = Field(
        default="read",
        description="Read the current plan, or replace it with the full ordered list.",
    )
    items: PlanItems = Field(
        default_factory=list,
        description="Plan items for update. Include unchanged items.",
    )


def _render(items: list[PlanItem]) -> str:
    return "\n".join(f"{_STATUS_MARKS[item.status]} {item.task}" for item in items)


class PlanTool(BaseTool):
    name: str = "plan"
    description: str = (
        "Track an ordered task checklist for this conversation. Read the current plan, "
        "or update it by providing the full list of tasks and their statuses. "
        "Use pending, in_progress, or completed. Include unchanged tasks in an update."
    )
    args_schema: ArgsSchema | None = PlanInput

    def _run(self, action: Literal["read", "update"] = "read", items: list[PlanItem] | None = None) -> str:
        context = require_tool_context()
        scope = (context.agent_id, context.session_id)
        if action == "update" and not items:
            raise ToolException("Provide at least one plan item to update the checklist.")

        try:
            root = tool_data_root()
            root.mkdir(mode=0o700, parents=True, exist_ok=True)
            with closing(sqlite3.connect(root / "plans.sqlite3")) as db, db:
                db.execute("""
                    CREATE TABLE IF NOT EXISTS plans (
                        agent_id TEXT NOT NULL,
                        session_id TEXT NOT NULL,
                        items TEXT NOT NULL,
                        PRIMARY KEY (agent_id, session_id)
                    )
                """)
                if action == "read":
                    row = db.execute(
                        "SELECT items FROM plans WHERE agent_id = ? AND session_id = ?", scope
                    ).fetchone()
                    if row is None:
                        return "(no plan yet; create one with action='update')"
                    return _render(_PLAN_ITEMS.validate_json(row[0]))

                db.execute("""
                    INSERT INTO plans (agent_id, session_id, items)
                    VALUES (?, ?, ?)
                    ON CONFLICT (agent_id, session_id) DO UPDATE SET items = excluded.items
                """, (*scope, json.dumps([item.model_dump() for item in items], ensure_ascii=False)))
        except (OSError, sqlite3.Error, ValueError):
            raise ToolException("Could not access the conversation plan.") from None

        completed = sum(item.status == "completed" for item in items)
        return f"Plan saved ({completed}/{len(items)} completed):\n{_render(items)}"


registry.register(PlanTool())
