import logging
from dataclasses import asdict, dataclass
from typing import Any, Generator, Literal

from langchain_core.messages import (
    AIMessage,
    AIMessageChunk,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from myhernes.providers.base import ChatProvider
from myhernes.session import ChatSession, create_session, load_session
from myhernes.tools.utils.registry import ToolRegistry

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
    type: EventType
    data: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _short(obj: Any, n: int = 200) -> str:
    s = str(obj)
    return s if len(s) <= n else s[:n] + f"...(+{len(s) - n})"


def _truncate_tool_output(text: str, limit: int = MAX_TOOL_OUTPUT_CHARS) -> str:
    """Caps large tool outputs (e.g. long terminal logs) to protect the context window."""
    if len(text) <= limit:
        return text
    half = limit // 2
    omitted = len(text) - limit
    return f"{text[:half]}\n\n...[truncated {omitted} chars]...\n\n{text[-half:]}"


def text_of(content: Any) -> str:
    """Extracts plain string from string or block-list content."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            b.get("text", "") if isinstance(b, dict) else str(b) for b in content
        )
    return str(content)


class AIAgent:
    def __init__(
        self, provider: ChatProvider, tools: ToolRegistry, system_prompt: str = ""
    ):
        self.provider = provider
        self.tools = tools
        self.system_prompt = system_prompt

    def _generate(
        self, messages: list[BaseMessage]
    ) -> Generator[AIMessageChunk, None, None]:
        """Pure LLM stream: yields raw AIMessageChunk objects from the provider."""
        for chunk in self.provider.stream(messages, tools=self.tools.all()):
            yield chunk

    def call_evnets(
        self, user_message: str, session: ChatSession
    ) -> Generator[AgentEvent, None, None]:
        """Orchestrates the agent loop and yields all AgentEvents."""
        checkpoint = len(session.messages)

        if self.system_prompt and (
            not session.messages or not isinstance(session.messages[0], SystemMessage)
        ):
            session.messages.insert(0, SystemMessage(content=self.system_prompt))
            checkpoint = len(session.messages)

        session.messages.append(HumanMessage(content=user_message))
        agent_reply: AIMessage | None = None

        try:
            if not session.name:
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
                # Consume AIMessageChunks from _generate and emit text_delta events
                full: AIMessageChunk | None = None
                for chunk in self._generate(session.messages):
                    text = text_of(chunk.content)
                    if text:
                        yield AgentEvent(type="text_delta", data={"text": text})

                    full = chunk if full is None else full + chunk
                    log.debug("usage: %s", getattr(full, "usage_metadata", None))

                if full is None:
                    raise RuntimeError("Model returned no output")

                # Convert accumulated AIMessageChunk into final AIMessage and append
                chunk_data = full.model_dump()
                chunk_data["type"] = "ai"
                chunk_data["content"] = text_of(full.content)
                agent_reply = AIMessage(**chunk_data)
                session.messages.append(agent_reply)

                if not agent_reply.tool_calls:
                    break

                # Execute tools and emit tool_start / tool_end events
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
                        tool_result = self.tools.execute(call)
                        raw_content = (
                            tool_result.content
                            if hasattr(tool_result, "content")
                            else tool_result
                        )
                        raw_output = text_of(raw_content)
                        safe_output = _truncate_tool_output(raw_output)
                        tool_msg = ToolMessage(
                            content=safe_output,
                            tool_call_id=tool_id,
                            name=tool_name,
                        )
                    except Exception as e:
                        is_error = True
                        log.exception("Tool execution failed: %s", tool_name)
                        tool_msg = ToolMessage(
                            content=f"Error executing tool: {e}",
                            tool_call_id=tool_id,
                            name=tool_name,
                        )

                    log.info(
                        "tool result: %s -> %s", tool_name, _short(tool_msg.content)
                    )
                    session.messages.append(tool_msg)

                    yield AgentEvent(
                        type="tool_end",
                        data={
                            "id": tool_id,
                            "name": tool_name,
                            "output": _short(tool_msg.content, 500),
                            "is_error": is_error,
                        },
                    )
            else:
                log.warning("Reached MAX_STEPS (%d) without final answer", MAX_STEPS)
                session.messages.append(
                    HumanMessage(
                        content=f"[system note: stopped after {MAX_STEPS} tool steps]"
                    )
                )
                yield AgentEvent(type="step_limit", data={"max_steps": MAX_STEPS})

        except BaseException as exc:
            log.exception(
                "call failed, rolling back %d messages",
                len(session.messages) - checkpoint,
            )
            del session.messages[checkpoint:]
            yield AgentEvent(type="error", data={"message": str(exc)})
            raise

        usage = getattr(agent_reply, "usage_metadata", None) if agent_reply else {}
        session.save_session()

        yield AgentEvent(
            type="turn_complete",
            data={
                "message_id": getattr(agent_reply, "id", None),
                "content": text_of(agent_reply.content) if agent_reply else "",
                "usage": usage or {},
            },
        )

    def call(
        self, user_message: str, session: ChatSession, stream_output: bool = False
    ) -> AIMessage | None:
        final_message = None
        for event in self.call_evnets(user_message, session):
            if event.type == "turn_complete":
                final_message = AIMessage(content=event.data.get("content", ""))

            if not stream_output:
                continue

            if event.type == "text_delta":
                print(event.data["text"], end="", flush=True)
            elif event.type == "tool_start":
                print(f"\n[Running {event.data['name']}...]", flush=True)
            elif event.type == "tool_end":
                print(
                    f"[Tool Output ({event.data['name']})]: {event.data['output']}",
                    flush=True,
                )
            elif event.type == "step_limit":
                print("\n[stopped: too many tool steps]", flush=True)

        return final_message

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

            if user_input.strip().lower() in ["exit", "quit"]:
                break

            try:
                print("Assistant: ", end="", flush=True)
                self.call(user_input, session, stream_output=True)
                print()
            except KeyboardInterrupt:
                print("\n[interrupted — call cancelled, session rolled back]")
            except Exception as e:
                log.exception("call failed")
                print(f"\n[call failed: {e} — rolled back, try again]")