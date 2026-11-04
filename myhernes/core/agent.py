import logging
from dataclasses import asdict, dataclass
from typing import Any, Generator, Literal
from uuid import uuid4

from langchain_core.messages import (
    AIMessage,
    AIMessageChunk,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
    message_chunk_to_message,
)
from myhernes.chat_schema import chat_messages, message_text
from myhernes.providers.base import ChatProvider
from myhernes.session import ChatSession, create_session, load_session
from myhernes.tools.utils.registry import ToolRegistry

log = logging.getLogger(__name__)

MAX_STEPS = 9999
MAX_TOOL_OUTPUT_CHARS = 12_000  # Prevent a huge terminal dump from blowing up context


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

class AIAgent:
    def __init__(
        self,
        provider: ChatProvider,
        tools: ToolRegistry,
        system_prompt: str = "",
        reasoning_effort: str = "low",
    ):
        self.provider = provider
        self.tools = tools
        self.system_prompt = system_prompt
        self.reasoning_effort = reasoning_effort

    def _generate(
        self, messages: list[BaseMessage]
    ) -> Generator[AIMessageChunk, None, None]:
        """Pure LLM stream: yields raw AIMessageChunk objects from the provider."""
        for chunk in self.provider.stream(
            messages, tools=self.tools.all(), reasoning_effort=self.reasoning_effort
        ):
            yield chunk

    def call_evnets(
        self, user_message: HumanMessage | str, session: ChatSession, user_message_id: str | None = None
    ) -> Generator[AgentEvent, None, None]:
        """Orchestrates the agent loop and yields all AgentEvents."""
        checkpoint = len(session.messages)

        if self.system_prompt and (
            not session.messages or not isinstance(session.messages[0], SystemMessage)
        ):
            session.messages.insert(0, SystemMessage(content=self.system_prompt))
            checkpoint = len(session.messages)

        if isinstance(user_message, str):
            user_message = HumanMessage(content=[{"type": "text", "text": user_message}], id=user_message_id or str(uuid4()))
        elif not isinstance(user_message, HumanMessage):
            raise TypeError("Expected a HumanMessage")
        if user_message_id:
            user_message.id = user_message_id
        elif not user_message.id:
            user_message.id = str(uuid4())
        session.messages.append(user_message)
        agent_reply: AIMessage | None = None

        try:
            if not session.name:
                try:
                    title_messages = [
                        SystemMessage(
                            content=(
                                "Generate a short, descriptive title for this conversation "
                                "based on the user's first message. "
                                "Use 3–6 words. Return only the title, without quotes."
                            )
                        ),
                        HumanMessage(content=message_text(user_message.content)[:1000] or "Conversation about attached files"),
                    ]
                    response = self.provider.invoke(title_messages)
                    title = message_text(response.content).strip().strip('"').strip("'")
                    if title:
                        session.rename_session(title)
                except Exception:
                    # A failed title call must not kill the whole turn.
                    log.warning("title generation failed", exc_info=True)

            for step in range(MAX_STEPS):
                message_id = str(uuid4())
                yield AgentEvent(type="message_start", data={
                    "message_id": message_id, "provider_id": session.provider_id, "model": session.model,
                })
                # Consume AIMessageChunks from _generate and emit text_delta events
                full: AIMessageChunk | None = None
                parts: list[dict[str, str]] = []
                for chunk in self._generate(session.messages):

                    for block in chunk.content_blocks:
                        if block["type"] == "reasoning":
                            if r := block.get("reasoning"):
                                if parts and parts[-1]["type"] == "reasoning":
                                    parts[-1]["text"] += r
                                else:
                                    parts.append({"type": "reasoning", "text": r})
                                yield AgentEvent(type="reasoning_delta", data={"message_id": message_id, "text": r})
                        elif block["type"] == "text":
                            if t := block.get("text"):
                                if parts and parts[-1]["type"] == "text":
                                    parts[-1]["text"] += t
                                else:
                                    parts.append({"type": "text", "text": t})
                                yield AgentEvent(type="text_delta", data={"message_id": message_id, "text": t})

                    full = chunk if full is None else full + chunk
                    log.debug("usage: %s", getattr(full, "usage_metadata", None))

                if full is None:
                    raise RuntimeError("Model returned no output")

                # Keep the provider's original content (including signed reasoning)
                # for future LLM context. Ordered display parts live in metadata.
                agent_reply = message_chunk_to_message(full)
                agent_reply.id = message_id
                agent_reply.response_metadata.update({
                    "chat_parts": parts, "provider_id": session.provider_id, "model": session.model,
                })
                for call in agent_reply.tool_calls:
                    if not call.get("id"):
                        call["id"] = str(uuid4())
                session.messages.append(agent_reply)

                if not agent_reply.tool_calls:
                    yield AgentEvent(type="message_complete", data={
                        "message": chat_messages(session.messages)[-1].model_dump(),
                    })
                    break

                # Execute tools and emit tool_start / tool_end events
                for call in agent_reply.tool_calls:
                    tool_name = call["name"]
                    tool_args = call.get("args", {})
                    tool_id = call.get("id", "")

                    log.info("tool call: %s args=%s", tool_name, _short(tool_args))
                    yield AgentEvent(
                        type="tool_start",
                        data={"message_id": message_id, "id": tool_id, "name": tool_name, "args": tool_args},
                    )

                    is_error = False
                    try:
                        tool_result = self.tools.execute(call)
                        raw_content = (
                            tool_result.content
                            if hasattr(tool_result, "content")
                            else tool_result
                        )
                        raw_output = message_text(raw_content)
                        safe_output = _truncate_tool_output(raw_output)
                        tool_msg = ToolMessage(
                            content=safe_output,
                            tool_call_id=tool_id,
                            name=tool_name,
                            status="error" if getattr(tool_result, "status", "success") == "error" else "success",
                        )
                        is_error = tool_msg.status == "error"
                    except Exception as e:
                        is_error = True
                        log.exception("Tool execution failed: %s", tool_name)
                        tool_msg = ToolMessage(
                            content=f"Error executing tool: {e}",
                            tool_call_id=tool_id,
                            name=tool_name,
                            status="error",
                        )

                    log.info(
                        "tool result: %s -> %s", tool_name, _short(tool_msg.content)
                    )
                    session.messages.append(tool_msg)

                    yield AgentEvent(
                        type="tool_end",
                        data={
                            "message_id": message_id,
                            "id": tool_id,
                            "name": tool_name,
                            "output": message_text(tool_msg.content),
                            "is_error": is_error,
                        },
                    )
                yield AgentEvent(type="message_complete", data={
                    "message": chat_messages(session.messages)[-1].model_dump(),
                })
            else:
                log.warning("Reached MAX_STEPS (%d) without final answer", MAX_STEPS)
                session.messages.append(
                    HumanMessage(
                        content=f"[system note: stopped after {MAX_STEPS} tool steps]"
                    )
                )
                yield AgentEvent(type="step_limit", data={"max_steps": MAX_STEPS})

        except GeneratorExit:
            # Client disconnected mid-stream; FastAPI is cancelling this
            # generator. Never swallow or re-yield during GeneratorExit.
            del session.messages[checkpoint:]
            log.info("stream cancelled by client, rolled back %d messages", len(session.messages) - checkpoint)
            raise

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
                "content": message_text(agent_reply.content) if agent_reply else "",
                "usage": usage or {},
            },
        )

    def call(
        self, user_message: HumanMessage | str, session: ChatSession, stream_output: bool = False
    ) -> AIMessage | None:
        final_message = None
        for event in self.call_evnets(user_message, session):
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
                print("\n[interrupted — call cancelled, session rolled back]")
            except Exception as e:
                log.exception("call failed")
                print(f"\n[call failed: {e} — rolled back, try again]")
