# tools/terminal.py
from typing import Any, Callable, Optional, Type
from pydantic import BaseModel, Field
from langchain_core.tools import BaseTool
from .shell import Shell, truncate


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
    args_schema: Type[BaseModel] = TerminalInput

    shell: Any                                            # a Shell instance
    approver: Optional[Callable[[str], bool]] = None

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