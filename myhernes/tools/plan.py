from typing import List
from pydantic import BaseModel, Field
from langchain_core.tools import BaseTool, ToolException
from langchain_core.tools.base import ArgsSchema

from myhernes.tools.utils.registry import registry
from myhernes.tools.files import _PROJECT_ROOT, _safe

import logging
log = logging.getLogger(__name__)


class PlanInput(BaseModel):
    action: str = Field(default="read", description="'update' to replace the whole plan, 'read' to display it")
    items: List[dict] = Field(
        default_factory=list,
        description="With action='update': ordered items like {'task': 'fix bug', 'status': 'in_progress'}. Status: pending | in_progress | completed",
    )


_PLAN_PATH = _PROJECT_ROOT / ".agent" / "plan.json"
_STATUS_OK = {"pending", "in_progress", "completed"}


def _render(items: List[dict]) -> str:
    lines = []
    for it in items:
        mark = {"pending": "[ ]", "in_progress": "[~]", "completed": "[x]"}.get(it.get("status", "pending"), "[?]")
        lines.append(f"{mark} {it.get('task', '')}")
    return "\n".join(lines) or "(empty plan)"


class PlanTool(BaseTool):
    name: str = "plan"
    description: str = (
        "Track a task plan across turns and sessions (like Codex update_plan / VS Code "
        "#todos). With action='update', give the FULL ordered list of items, each "
        "{'task': str, 'status': 'pending'|'in_progress'|'completed'} â€” include "
        "unchanged items too. Call it whenever plan state changes. action='read' "
        "shows the current plan."
    )
    args_schema: ArgsSchema | None = PlanInput

    def _run(self, action: str = "read", items: List[dict] | None = None) -> str:
        path = _safe(str(_PLAN_PATH), state_file=True)
        if action == "read":
            if not path.is_file():
                return "(no plan yet; create one with action='update')"
            try:
                import json
                stored = json.loads(path.read_text(encoding="utf-8")).get("items", [])
            except (OSError, ValueError):
                raise ToolException("Error reading plan.") from None
            return _render(stored)

        if action != "update":
            raise ToolException(f"Error: unknown action {action!r}; use 'update' or 'read'.")
        if not items:
            raise ToolException("Error: items must be a non-empty list (or use action='read').")

        cleaned = []
        for i, it in enumerate(items, 1):
            task = str(it.get("task", "")).strip()
            status = str(it.get("status", "pending")).strip()
            if not task:
                raise ToolException(f"Error: item {i} has an empty 'task'.")
            if status not in _STATUS_OK:
                raise ToolException(f"Error: item {i} status {status!r} invalid; use one of {sorted(_STATUS_OK)}.")
            cleaned.append({"task": task, "status": status})

        try:
            import json
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps({"items": cleaned}, indent=2), encoding="utf-8")
        except OSError:
            raise ToolException("Error writing plan.") from None

        n_done = sum(1 for x in cleaned if x["status"] == "completed")
        log.info("plan update: %d items (%d completed)", len(cleaned), n_done)
        return f"Plan saved ({n_done}/{len(cleaned)} completed):\n{_render(cleaned)}"


registry.register(PlanTool())
