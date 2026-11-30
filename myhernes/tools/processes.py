"""Run approved commands and monitor background processes for the current chat."""

import atexit
from dataclasses import dataclass, field
import json
import os
import signal
import subprocess
import sys
from threading import Lock, Thread, Timer
from typing import Annotated, Literal
from uuid import uuid4

from langchain_core.tools import ToolException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from myhernes.tools.utils.approved import ApprovedTool
from myhernes.tools.utils.context import require_tool_context
from myhernes.tools.utils.registry import registry
from myhernes.tools.utils.shell import _clean_env


class ProcessInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["start", "list", "poll", "log", "stop"]
    argv: list[Annotated[str, StringConstraints(max_length=3000)]] = Field(default_factory=list, max_length=30)
    process_id: str = Field(default="", max_length=32)
    timeout: int = Field(default=60, ge=1, le=300, description="Maximum runtime in seconds for a started process.")


class CodeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=1, max_length=12000, description="Python code to run. Print the result to stdout.")


@dataclass
class Process:
    popen: subprocess.Popen
    argv: list[str]
    scope: tuple[str, str]
    output: bytearray = field(default_factory=bytearray)
    timed_out: bool = False

    def stop(self):
        if self.popen.poll() is not None:
            return
        try:
            if os.name == "posix":
                os.killpg(self.popen.pid, signal.SIGKILL)
            else:
                self.popen.kill()
        except ProcessLookupError:
            pass

    def collect(self, timeout: int):
        def expire():
            if self.popen.poll() is None:
                self.timed_out = True
                self.stop()

        timer = Timer(timeout, expire)
        timer.daemon = True
        timer.start()
        try:
            with self.popen.stdout as stream:
                while data := stream.read1(4096):
                    self.output.extend(data)
                    if len(self.output) > 16000:
                        del self.output[:-16000]
            self.popen.wait()
        finally:
            timer.cancel()

    def result(self, *, output: bool = True) -> dict:
        result = {"argv": self.argv, "exit_code": self.popen.poll(), "timed_out": self.timed_out}
        if output:
            result["output"] = self.output.decode("utf-8", errors="replace")
        return result


def _start(argv: list[str]) -> Process:
    context = require_tool_context()
    if context.workspace is None:
        raise ToolException("A private workspace is required.")
    try:
        proc = subprocess.Popen(
            argv, cwd=context.workspace.root(), env={**_clean_env(), "PYTHONIOENCODING": "utf-8"},
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            start_new_session=os.name == "posix", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, ValueError):
        raise ToolException("Could not start the command. Check the executable and arguments.") from None
    return Process(proc, argv, (context.agent_id, context.session_id))


_processes: dict[str, Process] = {}
_lock = Lock()


@atexit.register
def _stop_processes():
    for process in _processes.values():
        process.stop()


class ProcessTool(ApprovedTool):
    name: str = "process"
    description: str = (
        "Start an approved background command in this agent's workspace using argv, then list, poll, read logs, "
        "or stop processes from this chat. Use action=start and pass the executable and arguments separately."
    )
    args_schema: type[BaseModel] = ProcessInput

    def run_approved(self, action, argv=None, process_id="", timeout=60) -> str:
        context = require_tool_context()
        scope = (context.agent_id, context.session_id)
        with _lock:
            if action == "start":
                if not argv or not argv[0].strip():
                    raise ToolException("Provide an executable and any arguments in argv.")
                if sum(p.popen.poll() is None for p in _processes.values()) >= 6:
                    raise ToolException("The workspace already has six running background processes.")
                for identifier in list(_processes):
                    if len(_processes) < 64:
                        break
                    if _processes[identifier].popen.poll() is not None:
                        del _processes[identifier]
                process_id = uuid4().hex
                process = _processes[process_id] = _start(argv)
                Thread(target=process.collect, args=(timeout,), daemon=True).start()
                return json.dumps({"process_id": process_id, "pid": process.popen.pid})
            if action == "list":
                return json.dumps([{"process_id": key, **p.result(output=False)}
                                   for key, p in _processes.items() if p.scope == scope])
            process = _processes.get(process_id)
            if process is None or process.scope != scope:
                raise ToolException("No process in this chat has that ID.")
            if action == "stop":
                process.stop()
            return json.dumps({"process_id": process_id, **process.result(output=action == "log")})


class ExecuteCodeTool(ApprovedTool):
    name: str = "execute_code"
    description: str = "Run approved Python code in the agent's workspace for up to 15 seconds and return stdout and stderr."
    args_schema: type[BaseModel] = CodeInput

    def run_approved(self, code: str) -> str:
        process = _start([sys.executable, "-I", "-u", "-c", code])
        worker = Thread(target=process.collect, args=(15,), daemon=True)
        worker.start()
        worker.join(17)
        if worker.is_alive():
            process.stop()
            raise ToolException("Python execution timed out.")
        outcome = process.result()
        if outcome["timed_out"] or outcome["exit_code"] != 0:
            raise ToolException(outcome["output"] or "Python execution failed or timed out.")
        return outcome["output"] or "Python exited successfully with no output."


registry.register(ProcessTool())
registry.register(ExecuteCodeTool())
