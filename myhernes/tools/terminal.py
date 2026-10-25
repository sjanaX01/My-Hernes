# tools/terminal.py
from typing import Any, Callable, Optional, Type, Annotated
from pydantic import BaseModel, Field
from langchain_core.tools import BaseTool
from .utils.shell import Shell, truncate
from myhernes.tools.utils.approval import Approver
from myhernes.tools.utils.shell import create_shell
import atexit
from config import Settings as st
from myhernes.tools.utils import registry
from langchain_core.tools.base import ArgsSchema

import logging
log = logging.getLogger(__name__)

def ask_user(command: str) -> bool:
    return input(f"\nRun `{command}`? [y/N] ").strip().lower() == "y"

# Tools Section
shell = create_shell()
atexit.register(shell.close)

# Tool schema 
class TerminalInput(BaseModel):
    command: str = Field(description="Shell command to run (bash). Must be non-interactive.")
    timeout: int = Field(default=30, ge=1, le=600, description="Timeout in seconds")


class TerminalTool(BaseTool):
    name: str = "terminal"
    description: str = (
        "Run a shell command in a persistent bash session and return its exit code, "
        "working directory and combined stdout/stderr. State persists between calls: "
        "`cd` and `export` carry over. Commands must be non-interactive (no editors, "
        "no prompts, no `less`). Use flags like `-y`. For long-running servers, run "
        "them in the background with `&` and redirect output to a file."
    )
    args_schema: ArgsSchema | None = TerminalInput

    shell: Any = shell                                     # a Shell instance
    approver: Optional[Callable[[str], bool]] = Approver(ask_user, mode=st.approval)

    def _run(self, command: str, timeout: int = 30) -> str:
        if self.approver and not self.approver(command):
            return "Command was rejected by the user. Do not retry it; ask what to do instead."

        r = self.shell.run(command, timeout=timeout)

        if r.timed_out:
            status = (f"TIMED OUT after {timeout}s. The shell was restarted, so any "
                      f"unsaved shell state (exported variables) is gone.")
        elif r.exit_code is None:
            status = "exit_code: unknown"
        else:
            status = f"exit_code: {r.exit_code}"

        body = truncate(r.output) or "(no output)"
        return f"{status}\ncwd: {r.cwd}\n--- output ---\n{body}"
    
registry.register(TerminalTool())