"""Store and retrieve reusable instructions in the agent's private workspace."""

import json
import os
from tempfile import NamedTemporaryFile
from typing import Annotated, Literal

from langchain_core.tools import BaseTool, ToolException
from pydantic import BaseModel, Field, StringConstraints

from myhernes.tools.files import _safe
from myhernes.tools.utils.context import require_tool_context
from myhernes.tools.utils.registry import registry


SkillName = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]{0,63}$")]


class SkillInput(BaseModel):
    name: SkillName = Field(description="Lowercase skill name with optional dashes or underscores.")


class ManageSkillInput(SkillInput):
    action: Literal["save", "delete"]
    content: str = Field(default="", max_length=10000, description="Complete Markdown instructions to save.")


def _skill_path(name: str | None = None):
    context = require_tool_context()
    if context.workspace is None:
        raise ToolException("A private workspace is required.")
    relative = ".agent/skills" if name is None else f".agent/skills/{name}.md"
    try:
        return _safe(relative, state_file=True, root=context.workspace.root())
    except OSError:
        raise ToolException("The skill path is restricted.") from None


class SkillsListTool(BaseTool):
    name: str = "skills_list"
    description: str = "List reusable skills saved for this agent. Use skill_view to read instructions."

    def _run(self) -> str:
        root = _skill_path()
        names = sorted(path.stem for path in root.glob("*.md") if path.is_file() and not path.is_symlink())
        return json.dumps({"skills": names[:100]})


class SkillViewTool(BaseTool):
    name: str = "skill_view"
    description: str = "Read a saved skill's Markdown instructions for the current task."
    args_schema: type[BaseModel] = SkillInput

    def _run(self, name: str) -> str:
        try:
            with _skill_path(name).open(encoding="utf-8") as skill:
                return skill.read(10000)
        except (OSError, UnicodeError):
            raise ToolException("The skill could not be read.") from None


class SkillManageTool(BaseTool):
    name: str = "skill_manage"
    description: str = "Save or delete reusable Markdown instructions for this agent."
    args_schema: type[BaseModel] = ManageSkillInput

    def _run(self, action: str, name: str, content: str = "") -> str:
        target = _skill_path(name)
        if action == "delete":
            if not target.exists():
                raise ToolException("No saved skill has that name.")
            target.unlink()
            return f"Deleted skill {name}."
        if not content.strip():
            raise ToolException("Provide the Markdown content for the skill.")
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = None
        try:
            with NamedTemporaryFile(mode="w", encoding="utf-8", dir=target.parent, delete=False) as skill:
                temporary = skill.name
                skill.write(content)
            os.replace(temporary, target)
            temporary = None
        finally:
            if temporary:
                os.unlink(temporary)
        return f"Saved skill {name}."


for tool in (SkillsListTool(), SkillViewTool(), SkillManageTool()):
    registry.register(tool)
