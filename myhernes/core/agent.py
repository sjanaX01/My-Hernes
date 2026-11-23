import logging
from dataclasses import asdict, dataclass
from typing import Any, Generator, Literal
from uuid import uuid4

from langchain_core.messages import (
    AIMessage,
    AIMessageChunk,
    HumanMessage,
    SystemMessage,
    ToolMessage,
    message_chunk_to_message,
)
from myhernes.utils.chat_schema import chat_messages, message_text
from myhernes.providers.base import ChatProvider
from myhernes.session import ChatSession, create_session, load_session
from myhernes.tools.utils.registry import ToolRegistry

log = logging.getLogger(__name__)

MAX_STEPS = 32
MAX_TOOL_OUTPUT_CHARS = 12_000  # Prevent large tool output from exhausting the context window
CLIENT_ERROR_MESSAGE = "The agent could not complete this turn."


class _EmptyModelResponse(RuntimeError):
    pass


EventType = Literal[
    "message_start",
    "message_complete",
    "reasoning_delta",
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


def _truncate_tool_output(text: str, limit: int = MAX_TOOL_OUTPUT_CHARS) -> str:
    """Caps large tool outputs (e.g. long terminal logs) to protect the context window."""
    if len(text) <= limit:
        return text
    half = limit // 2
    omitted = len(text) - limit
    return f"{text[:half]}\n\n...[truncated {omitted} chars]...\n\n{text[-half:]}"

class AIAgent:
    def __init__(
        self,
        provider: ChatProvider,
        tools: ToolRegistry,
        system_prompt: str = "",
        reasoning_effort: str = "low",
        *,
        id: str | None = None,
        name: str = "Jine",
        title: str = "",
        description: str = "",
        identity: str = "",
        behavior: str = "",
        avatar: dict | None = None,
    ):
        self.id = id or str(uuid4())
        self.name = name
        self.title = title
        self.provider = provider
        self.tools = tools
        self.system_prompt = system_prompt
        self.reasoning_effort = reasoning_effort
        self.description = description
        self.identity = identity
        self.behavior = behavior
        self.avatar = avatar

    def _generate(
        self, session: ChatSession
    ) -> Generator[AgentEvent, None, AIMessage]:
        """Stream one model response and return its complete provider message."""
        message_id = str(uuid4())
        yield AgentEvent(type="message_start", data={
            "message_id": message_id, "provider_id": session.provider_id, "model": session.model,
        })
        full: AIMessageChunk | None = None
        parts: list[dict[str, str]] = []
        for chunk in self.provider.stream(
            session.messages, tools=self.tools.all(), reasoning_effort=self.reasoning_effort
        ):
            for block in chunk.content_blocks:
                kind = block["type"]
                if kind not in {"reasoning", "text"}:
                    continue
                text = block.get("reasoning" if kind == "reasoning" else "text")
                if not text:
                    continue
                if parts and parts[-1]["type"] == kind:
                    parts[-1]["text"] += text
                else:
                    parts.append({"type": kind, "text": text})
                yield AgentEvent(
                    type="reasoning_delta" if kind == "reasoning" else "text_delta",
                    data={"message_id": message_id, "text": text},
                )
            full = chunk if full is None else full + chunk
            log.debug("usage: %s", full.usage_metadata)

        if full is None:
            raise _EmptyModelResponse("Model returned no output")

        # Keep original provider content, including signed reasoning, for context.
        # Ordered display parts live separately in metadata.
        reply = message_chunk_to_message(full)
        reply.id = message_id
        reply.response_metadata.update({
            "chat_parts": parts, "provider_id": session.provider_id, "model": session.model,
        })
        return reply

    def call_evnets(
        self, userMessage: HumanMessage | str, session: ChatSession, userMessage_id: str | None = None
    ) -> Generator[AgentEvent, None, None]:
        """Orchestrates the agent loop and yields all AgentEvents."""
        checkpoint = len(session.messages)

        if self.system_prompt and (
            not session.messages or not isinstance(session.messages[0], SystemMessage)
        ):
            session.messages.insert(0, SystemMessage(content=self.system_prompt))
            checkpoint = len(session.messages)

        if isinstance(userMessage, str):
            userMessage = HumanMessage(content=[{"type": "text", "text": userMessage}])
        elif not isinstance(userMessage, HumanMessage):
            raise TypeError("Expected a HumanMessage")
        userMessage.id = userMessage_id or userMessage.id or str(uuid4())
        session.messages.append(userMessage)
        agent_reply: AIMessage | None = None

        try:
            if not session.name:
                try:
                    title_messages = [
                        SystemMessage(
                            content=(
                                "Generate a short, descriptive title for this conversation "
                                "based on the user's first message. "
                                "Use 3â€“6 words. Return only the title, without quotes."
                            )
                        ),
                        HumanMessage(content=message_text(userMessage.content)[:1000] or "Conversation about attached files"),
                    ]
                    response = self.provider.invoke(title_messages)
                    title = message_text(response.content).strip().strip('"').strip("'")
                    if title:
                        session.rename_session(title)
                except Exception:
                    # A failed title call must not kill the whole turn.
                    log.warning("title generation failed", exc_info=True)

            for _ in range(MAX_STEPS):
                agent_reply = yield from self._generate(session)
                message_id = agent_reply.id
                for call in agent_reply.tool_calls:
                    if not call.get("id"):
                        call["id"] = str(uuid4())
                session.messages.append(agent_reply)

                # Execute tools and emit tool_start / tool_end events
                for call in agent_reply.tool_calls:
                    tool_name = call["name"]
                    tool_args = call.get("args", {})
                    tool_id = call.get("id", "")

                    log.info("tool call: %s", tool_name)
                    yield AgentEvent(
                        type="tool_start",
                        data={"message_id": message_id, "id": tool_id, "name": tool_name, "args": tool_args},
                    )

                    try:
                        tool_msg = self.tools.execute(call)
                        tool_msg.content = _truncate_tool_output(
                            message_text(tool_msg.content)
                        )
                    except Exception:
                        log.exception("Tool execution failed: %s", tool_name)
                        tool_msg = ToolMessage(
                            content="Tool execution failed.",
                            tool_call_id=tool_id,
                            name=tool_name,
                            status="error",
                        )

                    log.info("tool result: %s (%s)", tool_name, tool_msg.status)
                    session.messages.append(tool_msg)

                    yield AgentEvent(
                        type="tool_end",
                        data={
                            "message_id": message_id,
                            "id": tool_id,
                            "name": tool_name,
                            "output": message_text(tool_msg.content),
                            "is_error": tool_msg.status == "error",
                        },
                    )
                yield AgentEvent(type="message_complete", data={
                    "message": chat_messages(session.messages)[-1].model_dump(),
                })
                if not agent_reply.tool_calls:
                    break
            else:
                log.warning("Reached MAX_STEPS (%d) without final answer", MAX_STEPS)
                session.messages.append(
                    HumanMessage(
                        content=f"[system note: stopped after {MAX_STEPS} tool steps]"
                    )
                )
                yield AgentEvent(type="step_limit", data={"max_steps": MAX_STEPS})

            session.save_session()

        except (GeneratorExit, KeyboardInterrupt):
            log.info("Turn cancelled, rolling back %d messages", len(session.messages) - checkpoint)
            del session.messages[checkpoint:]
            raise

        except Exception as exc:
            log.exception(
                "call failed, rolling back %d messages",
                len(session.messages) - checkpoint,
            )
            del session.messages[checkpoint:]
            message = CLIENT_ERROR_MESSAGE
            if isinstance(exc, _EmptyModelResponse):
                message = "Model returned no output"
            yield AgentEvent(type="error", data={"message": message})
            raise

        usage = getattr(agent_reply, "usage_metadata", None) if agent_reply else {}
        yield AgentEvent(
            type="turn_complete",
            data={
                "message_id": getattr(agent_reply, "id", None),
                "content": message_text(agent_reply.content) if agent_reply else "",
                "usage": usage or {},
            },
        )

    def call(
        self, userMessage: HumanMessage | str, session: ChatSession, stream_output: bool = False
    ) -> AIMessage | None:
        final_message = None
        for event in self.call_evnets(userMessage, session):
            if event.type == "turn_complete":
                final_message = AIMessage(content=event.data.get("content", ""))

            if not stream_output:
                continue
            if event.type == "reasoning_delta":
                print("Reasoning: ", event.data["text"], end="", flush=True)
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
            if session is None:
                print(f"Session '{session_id}' not found.")
                return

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
                userMessage = HumanMessage(content=[{"type": "text", "text": user_input}])
                self.call(userMessage, session, stream_output=True)
                print()
            except KeyboardInterrupt:
                print("\n[interrupted â€” call cancelled, session rolled back]")
            except Exception as e:
                log.exception("call failed")
                print(f"\n[call failed: {e} â€” rolled back, try again]")
