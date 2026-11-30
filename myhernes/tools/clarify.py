"""Ask a question and receive the answer within the active chat turn."""

from typing import Annotated, Callable

from langchain_core.tools import ToolException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from myhernes.tools.utils.approved import ApprovedTool
from myhernes.tools.utils.registry import registry


class ClarifyInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=1000, description="A question the user can answer to unblock this turn.")
    choices: list[Annotated[str, StringConstraints(min_length=1, max_length=160)]] = Field(
        default_factory=list, max_length=6, description="Optional suggested answers.")


class ClarifyTool(ApprovedTool):
    name: str = "clarify"
    description: str = "Ask the user a clarifying question in the current chat and wait for their answer."
    args_schema: type[BaseModel] = ClarifyInput
    answer: Callable[[], str | None] | None = Field(default=None, exclude=True)
    approval_timeout: int = 90

    def run_approved(self, question: str, choices: list[str] | None = None) -> str:
        response = self.answer() if self.answer is not None else None
        if response is None:
            raise ToolException("The user did not provide an answer.")
        return response


registry.register(ClarifyTool())
