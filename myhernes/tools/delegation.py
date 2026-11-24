"""Run independent, model-only briefs within a single parent turn."""

import json
from collections.abc import Callable
from contextvars import Context
from queue import Empty, Queue
from threading import BoundedSemaphore, Lock, Thread
from time import monotonic
from typing import Annotated

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import BaseTool, ToolException
from langchain_core.tools.base import ArgsSchema
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from myhernes.tools.utils.context import require_tool_context
from myhernes.tools.utils.registry import registry
from myhernes.utils.chat_schema import message_text


_DELEGATION_TIMEOUT = 45.0
_TASK_SLOTS = BoundedSemaphore(6)
_SLOT_ADMISSION = Lock()
_MAX_REPLY_CHARS = 1800
_CONTROL_CHARS = dict.fromkeys(set(range(32)) - {9, 10}, " ")
_WORKER_PROMPT = (
    "You are an independent assistant. Answer the provided brief using only the information "
    "it contains and your existing knowledge. You have no tools and cannot take external "
    "actions. Return a concise result and identify any information needed to complete it."
)


class DelegateTasksInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tasks: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]] = Field(
        min_length=1,
        max_length=3,
        description="Independent, self-contained text briefs to answer in parallel, in result order.",
    )


def _reserve_slots(slots: BoundedSemaphore, count: int) -> None:
    with _SLOT_ADMISSION:
        for acquired in range(count):
            if not slots.acquire(blocking=False):
                for _ in range(acquired):
                    slots.release()
                raise ToolException("Delegation is busy. Try again when the running tasks finish.")


def _start_task(target: Callable[[int, str], None], index: int, brief: str) -> None:
    worker_context = Context()
    worker = Thread(
        target=worker_context.run,
        args=(target, index, brief),
        name="myhernes-delegate-task",
        daemon=True,
    )
    worker.start()


class DelegateTasksTool(BaseTool):
    name: str = "delegate_tasks"
    description: str = (
        "Ask up to three independent model-only helpers to analyze, draft, or review text in parallel. "
        "Each helper sees only its own brief and cannot use tools, access files, or take actions. "
        "Use self-contained briefs. Results are returned in task order."
    )
    args_schema: ArgsSchema = DelegateTasksInput

    def _run(self, tasks: list[str]) -> str:
        context = require_tool_context()
        slots = _TASK_SLOTS
        _reserve_slots(slots, len(tasks))
        if not context.reserve_delegated_tasks(len(tasks)):
            for _ in tasks:
                slots.release()
            raise ToolException("This turn has reached its limit of three delegated tasks.")

        result_queue: Queue[tuple[int, dict[str, str]]] = Queue()
        provider = context.provider
        effort = context.reasoning_effort

        def run_task(index: int, brief: str) -> None:
            try:
                reply = provider.invoke(
                    [SystemMessage(content=_WORKER_PROMPT), HumanMessage(content=brief)],
                    tools=(),
                    reasoning_effort=effort,
                )
                output = message_text(reply.content).strip()
                if reply.tool_calls or reply.invalid_tool_calls or not output:
                    result = {"status": "error", "output": "The delegated model did not return a usable text answer."}
                else:
                    limited = output[:_MAX_REPLY_CHARS].translate(_CONTROL_CHARS)
                    if len(output) > _MAX_REPLY_CHARS:
                        limited += "… [truncated]"
                    result = {"status": "completed", "output": limited}
            except Exception:
                result = {"status": "error", "output": "The delegated model could not complete this task."}
            finally:
                slots.release()
            result_queue.put((index, result))

        deadline = monotonic() + _DELEGATION_TIMEOUT
        results = {
            index: {"status": "timeout", "output": "The delegated task did not finish before the deadline."}
            for index in range(1, len(tasks) + 1)
        }
        started = 0
        for index, brief in enumerate(tasks, 1):
            try:
                _start_task(run_task, index, brief)
            except (RuntimeError, OSError):
                slots.release()
                results[index] = {"status": "error", "output": "The delegated task could not start."}
            else:
                started += 1

        for _ in range(started):
            try:
                index, result = result_queue.get(timeout=max(0, deadline - monotonic()))
            except Empty:
                break
            results[index] = result

        return json.dumps(
            {"tasks": [{"task": index, **result} for index, result in results.items()]},
            ensure_ascii=False,
        )


registry.register(DelegateTasksTool())
