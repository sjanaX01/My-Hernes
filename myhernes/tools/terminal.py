# tools/terminal.py
import sys
from typing import Any, Callable
from pydantic import BaseModel, Field
from langchain_core.tools import BaseTool, ToolException
from myhernes.config import ROOT_DIR, Settings
from myhernes.tools.utils import registry
from myhernes.tools.utils.approval import Approver
from myhernes.tools.utils.context import current_tool_context
from myhernes.tools.utils.shell import StatelessShell, truncate
from langchain_core.tools.base import ArgsSchema


def ask_user(command: str) -> bool:
    if not sys.stdin.isatty():
        return False
    try:
        return input(f"\nRun `{command!r}`? [y/N] ").strip().lower() == "y"
    except (EOFError, OSError):
        return False


# Tool schema 
class TerminalInput(BaseModel):
    command: str = Field(min_length=1, description="Shell command to run. Must be non-interactive.")
    timeout: int = Field(default=30, ge=1, le=600, description="Timeout in seconds")


class TerminalTool(BaseTool):
    name: str = "terminal"
    description: str = (
        "Run a non-interactive shell command after explicit user approval. "
        "Returns the exit code, working directory and output. "
        "Each command starts fresh in the project directory."
    )
    args_schema: ArgsSchema | None = TerminalInput

    shell: Any = Field(default_factory=lambda: StatelessShell(str(ROOT_DIR)))
    approver: Callable[[str], bool] | None = Field(
        default_factory=lambda: Approver(ask_user, mode=Settings.approval),
    )
    workspace_approver: Callable[[str], bool] | None = Field(default=None, exclude=True)

    def _run(self, command: str, timeout: int = 30) -> str:
        context = current_tool_context()
        approver = self.approver
        if context and context.workspace:
            approver = self.workspace_approver
            if approver is None:
                raise ToolException("Host shell commands are unavailable in an isolated agent workspace.")
        if approver is None or not approver(command):
            raise ToolException("Command requires explicit user approval. Do not retry it.")

        r = self.shell.run(command, timeout=timeout)

        if r.timed_out:
            raise ToolException(f"Command timed out after {timeout} seconds.")
        if r.exit_code is None:
            raise ToolException("Shell exited without reporting a status.")
        body = truncate(r.output) or "(no output)"
        result = f"exit_code: {r.exit_code}\ncwd: {r.cwd}\n--- output ---\n{body}"
        if r.exit_code != 0:
            raise ToolException(result)
        return result


registry.register(TerminalTool())
