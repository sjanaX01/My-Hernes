import json
from typing import Callable

from langchain_core.tools import BaseTool, ToolException
from pydantic import Field


class ApprovedTool(BaseTool):
    """A local tool that requires a decision for its exact arguments."""

    approver: Callable[[str], bool] | None = Field(default=None, exclude=True)
    approval_timeout: int = 30

    def approval_command(self, args: dict) -> str:
        validated = self.args_schema.model_validate(args).model_dump(mode="json")
        return f"{self.name}\n" + json.dumps(validated, sort_keys=True, indent=2, allow_nan=False)

    def _run(self, **args):
        if self.approver is None or not self.approver(self.approval_command(args)):
            raise ToolException("This tool call requires approval in the local chat.")
        return self.run_approved(**args)

    def run_approved(self, **args):
        raise NotImplementedError
