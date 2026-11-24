import logging
import time
from copy import copy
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
from myhernes.core.context import ContextLimitExceeded, ConversationContext
from myhernes.tools.memory import essential_memory
from myhernes.utils.chat_schema import chat_messages, message_text
from myhernes.providers.base import ChatProvider
from myhernes.providers.registry import get_provider
from myhernes.core.session import ChatSession, create_session, load_session, open_primary_session, session_turn_lock
from myhernes.tools.utils.context import AgentWorkspace, ToolContext, tool_context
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


def _provider_context_window(provider: ChatProvider) -> int | None:
    return next((model.context_window for model in getattr(type(provider), "models", ())
                 if model.id == provider.model_id), None)

class AIAgent:
    def __init__(
        self,
        provider: ChatProvider,
        tools: ToolRegistry,
        system_prompt: str = "",
        reasoning_effort: str = "low",
        *,
        id: str | None = None,
        name: str = "",
        title: str = "",
        description: str = "",
        identity: str = "",
        behavior: str = "",
        avatar: dict | None = None,
        allow_shared_workspace: bool = False,
        context_window: int | None = None,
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
        self.workspace = AgentWorkspace(self.id, allow_shared_workspace)
        self.context_window = context_window or _provider_context_window(provider)

    def _model_history(self, session: ChatSession) -> list[BaseMessage]:
        history = session.messages
        if not self.system_prompt:
            return history
        start = int(bool(history) and isinstance(history[0], SystemMessage))
        return [SystemMessage(content=self.system_prompt), *history[start:]]

    def compact_context(
        self, session: ChatSession, context: ConversationContext | None = None, *, force: bool = False,
    ) -> bool:
        if session.agent_id is not None and session.agent_id != self.id:
            raise ValueError("This conversation belongs to another agent.")
        context = context or ConversationContext(self.tools.all(), self.context_window)
        through = session.compacted_through
        cutoff = context.compaction_cutoff(session.messages, through, force=force)
        if cutoff <= through:
            return False
        summary = context.summarize(
            session.messages[through:cutoff], session.context_summary,
            lambda messages: self.provider.invoke(messages, reasoning_effort="low"),
        )
        session.compacted_through, session.context_summary = cutoff, summary
        return True

    def validate_context(self, session: ChatSession, current: HumanMessage) -> ConversationContext:
        history = self._model_history(session)
        system = history[0] if history and isinstance(history[0], SystemMessage) else None
        context = ConversationContext(self.tools.all(), self.context_window)
        context.validate_request(system, current)
        return context

    def _generate(
        self, session: ChatSession, context: ConversationContext, memory: list[str],
    ) -> Generator[AgentEvent, None, AIMessage]:
        """Stream one model response and return its complete provider message."""
        message_id = str(uuid4())
        yield AgentEvent(type="message_start", data={
            "message_id": message_id, "provider_id": session.provider_id, "model": session.model,
        })
        full: AIMessageChunk | None = None
        parts: list[dict[str, str]] = []
        history = self._model_history(session)
        through = session.compacted_through
        if through:
            stored_prompt = int(isinstance(session.messages[0], SystemMessage))
            model_prompt = int(isinstance(history[0], SystemMessage))
            history = [*history[:model_prompt], *history[through - stored_prompt + model_prompt:]]
        selection = context.build(history, memory, session.context_summary)

        log.debug("Model context estimates %d/%d input tokens, %d history messages omitted",
                  selection.estimated_input_tokens, selection.input_budget, selection.omitted_history_messages)
        for chunk in self.provider.stream(
            selection.messages, tools=self.tools.all(), reasoning_effort=self.reasoning_effort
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
            "myhernes_replied_at_ns": time.time_ns(),
        })
        return reply

    def call_evnets(
        self, userMessage: HumanMessage | str, session: ChatSession, userMessage_id: str | None = None
    ) -> Generator[AgentEvent, None, None]:
        """Orchestrates the agent loop and yields all AgentEvents."""
        if session.agent_id is not None and session.agent_id != self.id:
            raise ValueError("This conversation belongs to another agent.")
        checkpoint = len(session.messages)
        original_agent_id = session.agent_id
        original_compaction = session.compacted_through, session.context_summary

        if isinstance(userMessage, str):
            userMessage = HumanMessage(content=[{"type": "text", "text": userMessage}])
        elif not isinstance(userMessage, HumanMessage):
            raise TypeError("Expected a HumanMessage")
        userMessage.id = userMessage_id or userMessage.id or str(uuid4())
        conversation_context = self.validate_context(session, userMessage)
        notes = essential_memory(self.id) if any(tool.name == "memory" for tool in self.tools.all()) else []
        session.messages.append(userMessage)
        agent_reply: AIMessage | None = None
        context = ToolContext(
            self.id, session.id, self.provider, self.reasoning_effort,
            workspace=self.workspace, history=tuple(session.messages[:checkpoint]),
        )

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

            compaction_failed = False
            for _ in range(MAX_STEPS):
                if not compaction_failed:
                    try:
                        self.compact_context(session, conversation_context)
                    except Exception:
                        compaction_failed = True
                        log.warning("Context summarization failed; using bounded transcript excerpts", exc_info=True)
                agent_reply = yield from self._generate(session, conversation_context, notes)
                message_id = agent_reply.id
                for call in agent_reply.tool_calls:
                    if not call.get("id"):
                        call["id"] = str(uuid4())
                round_start = len(session.messages)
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
                        with tool_context(context):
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
                    "message": chat_messages(session.messages[round_start:])[0].model_dump(),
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

            session.agent_id = self.id
            session.save_session()

        except (GeneratorExit, KeyboardInterrupt):
            log.info("Turn cancelled, rolling back %d messages", len(session.messages) - checkpoint)
            del session.messages[checkpoint:]
            session.agent_id = original_agent_id
            session.compacted_through, session.context_summary = original_compaction
            raise

        except Exception as exc:
            log.exception(
                "call failed, rolling back %d messages",
                len(session.messages) - checkpoint,
            )
            del session.messages[checkpoint:]
            session.agent_id = original_agent_id
            session.compacted_through, session.context_summary = original_compaction
            message = CLIENT_ERROR_MESSAGE
            if isinstance(exc, ContextLimitExceeded):
                message = str(exc)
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
            session_id = open_primary_session(self.id, self.provider.id, self.provider.model_id).id
        elif load_session(session_id) is None:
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

            command = user_input.strip().lower()
            if command in ["exit", "quit"]:
                break

            try:
                if command == "/new":
                    session = create_session()
                    session.agent_id = self.id
                    session.provider_id, session.model = self.provider.id, self.provider.model_id
                    session.set_system_prompt(self.system_prompt)
                    session.save_session()
                    session_id = session.id
                    print(f"New chat: {session_id}")
                    continue

                lock = session_turn_lock(session_id)
                if not lock.acquire(blocking=False):
                    print("Another turn is running in this conversation. Retry when it finishes.")
                    continue
                try:
                    session = load_session(session_id)
                    if session is None:
                        print(f"Session '{session_id}' not found.")
                        break
                    agent = self
                    selection = (self.provider.id, self.provider.model_id)
                    if session.model_override and (session.provider_id, session.model) != selection:
                        agent = copy(self)
                        agent.provider = get_provider(session.provider_id, session.model)
                        agent.context_window = _provider_context_window(agent.provider)
                    elif not session.model_override:
                        session.provider_id, session.model = selection
                    session.set_system_prompt(agent.system_prompt)
                    if command == "/compact":
                        if agent.compact_context(session, force=True):
                            session.save_session()
                            print("Context compacted.")
                        else:
                            print("No additional history to compact.")
                    else:
                        print("Assistant: ", end="", flush=True)
                        agent.call(user_input, session, stream_output=True)
                        print()
                finally:
                    lock.release()
            except KeyboardInterrupt:
                print("\n[interrupted â€” call cancelled, session rolled back]")
            except Exception as e:
                log.exception("call failed")
                print(f"\n[call failed: {e} â€” rolled back, try again]")
