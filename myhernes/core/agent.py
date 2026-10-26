from dataclasses import dataclass, asdict
from typing import Any, Generator, Literal
from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage, ToolMessage, BaseMessage, SystemMessage
from myhernes.session import create_session, ChatSession, load_session
from myhernes.providers.base import ChatProvider
from myhernes.tools.utils.registry import ToolRegistry

import logging
log = logging.getLogger(__name__)

MAX_STEPS = 15
MAX_TOOL_OUTPUT_CHARS = 12_000  # Prevent a huge terminal dump from blowing up context


EventType = Literal[
    "text_delta",
    "tool_start",
    "tool_end",
    "step_limit",
    "turn_complete",
    "error",
]


@dataclass
class AgentEvent:
    """Structured event emitted by the agent loop (Codex / Hermes pattern).
    Both the CLI and FastAPI SSE consume these same events."""
    type: EventType
    data: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _short(obj, n: int = 200) -> str:
    s = str(obj)
    return s if len(s) <= n else s[:n] + f"...(+{len(s) - n})"


def _truncate_tool_output(text: str, limit: int = MAX_TOOL_OUTPUT_CHARS) -> str:
    """Caps large tool outputs (e.g. long terminal logs) to protect the context window."""
    if len(text) <= limit:
        return text
    half = limit // 2
    omitted = len(text) - limit
    return f"{text[:half]}\n\n...[truncated {omitted} chars]...\n\n{text[-half:]}"


def text_of(content) -> str:
    """Extracts plain string from string or block-list content."""
    if isinstance(content, str):
        return content
    return "".join(
        b.get("text", "") if isinstance(b, dict) else str(b) for b in content
    )


class AIAgent:
    """Production-style event-driven agent loop inspired by Hermes Agent & Codex CLI.

    Core principle:
    - `run_events()` is the single source of truth. It NEVER calls `print()` directly;
      instead it yields structured `AgentEvent` objects (`text_delta`, `tool_start`,
      `tool_end`, `turn_complete`).
    - FastAPI SSE (`stream_events()` / `stream_turn()`), REST (`turn()`), and the
      Terminal REPL (`run()`) are thin consumers on top of `run_events()`.
    """

    def __init__(self, provider: ChatProvider, tools: ToolRegistry, system_prompt: str):
        self.provider = provider
        self.tools = tools

    def _generate(
        self, messages
    ) -> Generator[AgentEvent, None, AIMessage]:
        """Streams a single LLM call, yielding `text_delta` events and returning
        the merged AIMessage (including tool_calls and usage_metadata)."""
        full: AIMessageChunk | None = None

        for chunk in self.provider.stream(messages, tools=self.tools.all()):
            text = text_of(chunk.content)
            if text:
                yield AgentEvent(type="text_delta", data={"text": text})
            full = chunk if full is None else full + chunk
            log.debug("usage: %s", getattr(full, "usage_metadata", None))

        if full is None:
            raise RuntimeError("Model returned no output")

        usage = getattr(full, "usage_metadata", None)
        return AIMessage(
            content=text_of(full.content),
            tool_calls=full.tool_calls,
            usage_metadata=usage,
        )

    def run_events(
        self, user_message: str, session: ChatSession
    ) -> Generator[AgentEvent, None, AIMessage | None]:
        """Core production agent loop yielding structured `AgentEvent` objects."""
        checkpoint = len(session.messages)  # Taken BEFORE appending HumanMessage
        session.messages.append(HumanMessage(content=user_message))
        agent_reply: AIMessage | None = None

        try:
            if not session.name:
                # Small session context for rename the session name
                title_messages = [
                        SystemMessage(
                            content=(
                                "Generate a short, descriptive title for this conversation "
                                "based on the user's first message. "
                                "Use 3–6 words. Return only the title, without quotes."
                            )
                        ),
                        HumanMessage(content=user_message),
                    ]
                response = self.provider.invoke(title_messages)
                title = text_of(response.content).strip().strip('"').strip("'")
                if title:
                    session.rename_session(title)
                
            for step in range(MAX_STEPS):
                agent_reply = yield from self._generate(session.messages)
                session.messages.append(agent_reply)

                if not agent_reply.tool_calls:
                    break

                for call in agent_reply.tool_calls:
                    tool_name = call["name"]
                    tool_args = call.get("args", {})
                    tool_id = call.get("id", "")

                    log.info("tool call: %s args=%s", tool_name, _short(tool_args))
                    yield AgentEvent(
                        type="tool_start",
                        data={"id": tool_id, "name": tool_name, "args": tool_args},
                    )

                    is_error = False
                    try:
                        result = self.tools.execute(call)
                        raw_output = text_of(result.content)
                        safe_output = _truncate_tool_output(raw_output)
                        result = ToolMessage(
                            content=safe_output,
                            tool_call_id=tool_id,
                            name=tool_name,
                        )
                    except Exception as e:
                        is_error = True
                        log.exception("Tool execution failed: %s", tool_name)
                        result = ToolMessage(
                            content=f"Error executing tool: {e}",
                            tool_call_id=tool_id,
                            name=tool_name,
                        )

                    log.info("tool result: %s -> %s", tool_name, _short(result.content))
                    session.messages.append(result)

                    yield AgentEvent(
                        type="tool_end",
                        data={
                            "id": tool_id,
                            "name": tool_name,
                            "output": _short(result.content, 500),
                            "is_error": is_error,
                        },
                    )
            else:
                log.warning("Reached MAX_STEPS (%d) without final answer", MAX_STEPS)
                session.messages.append(
                    HumanMessage(
                        content=(
                            f"[system note: the previous turn stopped after {MAX_STEPS} "
                            f"tool steps; some work may be unfinished.]"
                        )
                    )
                )
                yield AgentEvent(
                    type="step_limit",
                    data={"max_steps": MAX_STEPS},
                )

        except BaseException as exc:
            log.exception(
                "turn failed, rolling back %d messages",
                len(session.messages) - checkpoint,
            )
            del session.messages[checkpoint:]
            yield AgentEvent(type="error", data={"message": str(exc)})
            raise

        usage = getattr(agent_reply, "usage_metadata", None) if agent_reply else None
        if usage:
            log.info(
                "turn usage: in=%s out=%s total=%s",
                usage.get("input_tokens"),
                usage.get("output_tokens"),
                usage.get("total_tokens"),
            )

        session.save_session()
        yield AgentEvent(
            type="turn_complete",
            data={
                "message_id": getattr(agent_reply, "id", None),
                "usage": usage or {},
            },
        )
        return agent_reply

    # This is same as tun I build this only for api purpose 
    def stream_turn(
        self, user_message: str, session: ChatSession
    ) -> Generator[str, None, AIMessage | None]:
        """Yields plain text chunks for simple text streaming."""
        gen = self.run_events(user_message, session)
        try:
            while True:
                event = next(gen)
                if event.type == "text_delta":
                    yield event.data["text"]
                    print(event)
        except StopIteration as e:
            return e.value

    def turn(
        self, user_message: str, session: ChatSession, stream_output: bool = False
    ) -> AIMessage | None:
        """Consumes `run_events()` synchronously (optionally printing to terminal)
        and returns the final `AIMessage`."""
        gen = self.run_events(user_message, session)
        try:
            while True:
                event = next(gen)
                if not stream_output:
                    continue
                if event.type == "text_delta":
                    print(event.data["text"], end="", flush=True)
                elif event.type == "tool_start":
                    print(f"\n[Running {event.data['name']}...]", flush=True)
                elif event.type == "tool_end":
                    print(f"[Tool Output ({event.data['name']})]: {event.data['output']}", flush=True)
                elif event.type == "step_limit":
                    print("\n[stopped: too many tool steps]", flush=True)
        except StopIteration as e:
            return e.value

    def run(self, session_id: str | None = None):
        """Interactive terminal REPL."""
        if session_id is None:
            session = create_session()

        else:
            session = load_session(session_id)
        while True:
            try:
                user_input = input("\nYou: ")
            except EOFError:
                print()
                log.info("stdin closed, exiting")
                break
            except KeyboardInterrupt:
                print("^C")
                continue

            if user_input.lower() in ["exit", "quit"]:
                break

            try:
                print("Assistant: ", end="", flush=True)
                self.turn(user_input, session, stream_output=True)
                print()
            except KeyboardInterrupt:
                print("\n[interrupted — turn cancelled, session rolled back]")
            except Exception as e:
                log.exception("turn failed")
                print(f"\n[turn failed: {e} — rolled back, try again]")