import logging
import time
from contextlib import contextmanager
from copy import copy
from dataclasses import asdict, dataclass
from typing import Any, Generator, Iterator, Literal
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
from myhernes.core.session import (
    ChatSession,
    create_session,
    load_session,
    open_primary_session,
    session_turn_lock,
)
from myhernes.providers.base import ChatProvider
from myhernes.providers.registry import get_provider
from myhernes.tools.memory import essential_memory
from myhernes.tools.projects import project_workspace
from myhernes.tools.utils.context import AgentWorkspace, ToolContext, tool_context
from myhernes.tools.utils.registry import ToolRegistry
from myhernes.utils.chat_schema import chat_messages, message_text

log = logging.getLogger(__name__)

MAX_STEPS = 32
MAX_TOOL_OUTPUT_CHARS = 12_000  # keeps big tool output from exhausting the context window
MAX_TOOL_ERROR_CHARS = 500
CLIENT_ERROR_MESSAGE = "The agent could not complete this turn."


class _EmptyModelResponse(RuntimeError):
    pass


class SessionBusy(RuntimeError):
    """Another turn is already running in this session."""


class SessionNotFound(LookupError):
    pass


# Events (the contract between the agent and any UI)

EventType = Literal[
    "message_start",
    "message_complete",
    "reasoning_delta",
    "text_delta",
    "tool_start",
    "tool_end",
    "step_limit",
    "turn_complete", 
    "title",          
    "error",
]


@dataclass
class AgentEvent:
    type: EventType
    data: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _truncate_tool_output(text: str, limit: int = MAX_TOOL_OUTPUT_CHARS) -> str:
    """Keep the head and tail of long tool output, drop the middle."""
    if len(text) <= limit:
        return text
    half = limit // 2
    omitted = len(text) - limit
    return f"{text[:half]}\n\n...[truncated {omitted} chars]...\n\n{text[-half:]}"


def _provider_context_window(provider: ChatProvider) -> int | None:
    models = getattr(type(provider), "models", ())
    return next((m.context_window for m in models if m.id == provider.model_id), None)


def _avoid_splitting_tool_round(messages: list[BaseMessage], cutoff: int) -> int:
    """Move a compaction cutoff back so it never lands between an AI message
    that has tool_calls and its ToolMessages (providers reject orphaned results)."""
    while 0 < cutoff < len(messages) and isinstance(messages[cutoff], ToolMessage):
        cutoff -= 1
    return cutoff


def _append_part(parts: list[dict[str, str]], kind: str, text: str) -> None:
    """Merge consecutive same-kind deltas so display parts stay ordered and compact."""
    if parts and parts[-1]["type"] == kind:
        parts[-1]["text"] += text
    else:
        parts.append({"type": kind, "text": text})


def _as_human_message(message: HumanMessage | str) -> HumanMessage:
    if isinstance(message, str):
        return HumanMessage(content=[{"type": "text", "text": message}])
    if not isinstance(message, HumanMessage):
        raise TypeError("Expected a HumanMessage or str")
    return message

'''
Main core agent
'''

class AIAgent:
    def __init__(
        self,
        *,
        provider: ChatProvider,
        tools: ToolRegistry,
        system_prompt: str = "",
        id: str | None = None,
        name: str = "",
        description: str = "",
        identity: str = "",
        behavior: str = "",
        avatar: dict | None = None,
        allow_shared_workspace: bool = False,
        context_window: int | None = None,
    ):
        self.id = id or str(uuid4())
        self.name = name
        self.provider = provider
        self.tools = tools
        self.system_prompt = system_prompt
        self.description = description
        self.identity = identity
        self.behavior = behavior
        self.avatar = avatar
        self.workspace = AgentWorkspace(self.id, allow_shared_workspace)
        self.context_window = context_window or _provider_context_window(provider)


    def _model_history(self, session: ChatSession) -> list[BaseMessage]:
        messages = session.messages
        stored_system = messages[:1] if messages and isinstance(messages[0], SystemMessage) else []
        system = [SystemMessage(content=self.system_prompt)] if self.system_prompt else stored_system
        start = max(session.compacted_through, len(stored_system))
        return [*system, *messages[start:]]

    def _new_context(self) -> ConversationContext:
        return ConversationContext(self.tools.all(), self.context_window)

    def validate_context(self, session: ChatSession, current: HumanMessage) -> ConversationContext:
        history = self._model_history(session)
        system = history[0] if history and isinstance(history[0], SystemMessage) else None
        context = self._new_context()
        context.validate_request(system, current)
        return context

    def compact_context(
        self, session: ChatSession, context: ConversationContext | None = None, *, force: bool = False,
    ) -> bool:
        context = context or self._new_context()
        through = session.compacted_through
        cutoff = context.compaction_cutoff(session.messages, through, force=force)
        cutoff = _avoid_splitting_tool_round(session.messages, cutoff)
        if cutoff <= through:
            return False
        summary = context.summarize(
            session.messages[through:cutoff], session.context_summary,
            lambda messages: self.provider.invoke(messages, reasoning_effort="low"),
        )
        session.compacted_through, session.context_summary = cutoff, summary
        return True

    def _try_compact(self, session: ChatSession, context: ConversationContext) -> bool:
        """Returns False if compaction failed (caller stops retrying this turn)."""
        try:
            self.compact_context(session, context)
            return True
        except Exception:
            log.warning("Context summarization failed; using bounded transcript excerpts", exc_info=True)
            return False


    def _generate(
        self, session: ChatSession, reasoning_effort: str, context: ConversationContext, memory: list[str],
    ) -> Generator[AgentEvent, None, AIMessage]:
        message_id = str(uuid4())
        yield AgentEvent("message_start", {
            "message_id": message_id, 
            "provider_id": session.provider_id, 
            "model": session.model,
        })

        selection = context.build(self._model_history(session), memory, session.context_summary)
        log.debug(
            "Model context estimates %d/%d input tokens, %d history messages omitted",
            selection.estimated_input_tokens, selection.input_budget, selection.omitted_history_messages,
        )

        full: AIMessageChunk | None = None
        parts: list[dict[str, str]] = []

        for chunk in self.provider.stream(
            selection.messages, tools=self.tools.all(), reasoning_effort=reasoning_effort,
        ):
            for block in chunk.content_blocks:
                kind = block["type"]
                if kind not in {"reasoning", "text"}:
                    continue
                text = block.get("reasoning" if kind == "reasoning" else "text")
                if not text:
                    continue
                _append_part(parts, kind, text)
                yield AgentEvent(
                    "reasoning_delta" if kind == "reasoning" else "text_delta",
                    {"message_id": message_id, "text": text},
                )
            full = chunk if full is None else full + chunk
            log.debug("usage: %s", full.usage_metadata)

        if full is None:
            raise _EmptyModelResponse("Model returned no output")


        reply = message_chunk_to_message(full)
        reply.id = message_id
        reply.response_metadata.update({
            "chat_parts": parts, "provider_id": session.provider_id, "model": session.model,
            "myhernes_replied_at_ns": time.time_ns(),
        })
        for call in reply.tool_calls:
            if not call.get("id"):
                call["id"] = str(uuid4())
        return reply


    def _execute_tool(self, call: dict[str, Any], context: ToolContext) -> ToolMessage:
        log.info("Tool call: %s", call["name"])
        try:
            with tool_context(context):
                result = self.tools.execute(call)
        except Exception as exc:
            log.exception("Tool execution failed: %s", call["name"])
            detail = f"{type(exc).__name__}: {exc}"[:MAX_TOOL_ERROR_CHARS]
            return ToolMessage(
                content=f"Tool execution failed. {detail}",
                tool_call_id=call["id"], name=call["name"], status="error",
            )

        if isinstance(result.content, str):
            result.content = _truncate_tool_output(result.content)
        else:
            for block in result.content:
                if isinstance(block, dict) and block.get("type") == "text":
                    block["text"] = _truncate_tool_output(block["text"])
        return result

    def _run_tools(
        self, reply: AIMessage, session: ChatSession, context: ToolContext,
    ) -> Generator[AgentEvent, None, None]:
        for call in reply.tool_calls:
            info = {"message_id": reply.id, "id": call["id"], "name": call["name"]}
            yield AgentEvent("tool_start", {**info, "args": call.get("args", {})})

            result = self._execute_tool(call, context)
            session.messages.append(result)
            log.info("Tool result: %s (%s)", call["name"], result.status)

            yield AgentEvent("tool_end", {
                **info,
                "output": message_text(result.content),
                "is_error": result.status == "error",
            })

    def _agent_loop(
        self, session: ChatSession, context: ConversationContext, notes: list[str], tool_ctx: ToolContext,
    ) -> Generator[AgentEvent, None, AIMessage | None]:
        """model -> tools -> model ... until no tool calls or MAX_STEPS."""
        compaction_ok = True
        reply: AIMessage | None = None

        for _ in range(MAX_STEPS):
            if compaction_ok:
                compaction_ok = self._try_compact(session, context)

            reply = yield from self._generate(session, context, notes)

            round_start = len(session.messages)
            session.messages.append(reply)
            yield from self._run_tools(reply, session, tool_ctx)

            message = chat_messages(session.messages[round_start:])[0]
            yield AgentEvent("message_complete", {"message": message.model_dump()})

            if not reply.tool_calls:
                return reply

        log.warning("Reached MAX_STEPS (%d) without final answer", MAX_STEPS)
        session.messages.append(HumanMessage(content=f"[system note: stopped after {MAX_STEPS} tool steps]"))
        yield AgentEvent("step_limit", {"max_steps": MAX_STEPS})
        return reply

    def _run_turn(
        self,
        user_message: HumanMessage | str,
        session: ChatSession,
        reasoning_effort: str,
        user_message_id: str | None = None,

    ) -> Generator[AgentEvent, None, None]:
        user_message = _as_human_message(user_message)
        user_message.id = user_message_id or user_message.id or str(uuid4())

        context = self.validate_context(session, user_message)
        notes = essential_memory(self.id) if any(t.name == "memory" for t in self.tools.all()) else []

        # Snapshot for rollback: a failed turn leaves the session untouched.
        checkpoint = len(session.messages)
        original_agent_id = session.agent_id
        original_compaction = (session.compacted_through, session.context_summary)

        session.messages.append(user_message)
        # Built after the append so tools can see the current user message.
        tool_ctx = ToolContext(
            self.id, session.id, self.provider, reasoning_effort,
            workspace=project_workspace(self.workspace, session.id),
            history=tuple(session.messages),
        )

        try:
            reply = yield from self._agent_loop(session, context, notes, tool_ctx)
            session.agent_id = self.id
            session.save_session()
        except (Exception, GeneratorExit, KeyboardInterrupt):
            del session.messages[checkpoint:]
            session.agent_id = original_agent_id
            session.compacted_through, session.context_summary = original_compaction
            raise

        yield AgentEvent("turn_complete", {
            "message_id": reply.id if reply else None,
            "content": message_text(reply.content) if reply else "",
            "usage": (getattr(reply, "usage_metadata", None) or {}) if reply else {},
        })

        title = self._generate_title(session, user_message)
        if title:
            yield AgentEvent("title", {"title": title})

    def _generate_title(self, session: ChatSession, user_message: HumanMessage) -> str | None:
        if session.name:
            return None
        try:
            first_message = message_text(user_message.content)[:1000]
            prompt = [
                SystemMessage(content=(
                    "Generate a short, descriptive title for this conversation based "
                    "on the user's first message. Use 3 to 6 words. "
                    "Return only the title, without quotes."
                )),
                HumanMessage(content=first_message or "Conversation about attached files"),
            ]
            response = self.provider.invoke(prompt)
            title = message_text(response.content).strip().strip("\"'")
            if not title:
                return None
            session.rename_session(title)
            session.save_session()
            return title
        except Exception:
            log.warning("Title generation failed", exc_info=True)
            return None


    def call_events(
        self,
        user_message: HumanMessage | str,
        session: ChatSession,
        user_message_id: str | None = None,
        *,
        propagate_errors: bool = False,
    ) -> Generator[AgentEvent, None, None]:

        try:
            yield from self._run_turn(user_message, session, user_message_id)
        except ContextLimitExceeded as exc:
            yield AgentEvent("error", {"message": str(exc)})
            if propagate_errors:
                raise
        except _EmptyModelResponse:
            log.exception("Model returned no output")
            yield AgentEvent("error", {"message": "Model returned no output"})
            if propagate_errors:
                raise
        except Exception:
            log.exception("Agent turn failed")
            yield AgentEvent("error", {"message": CLIENT_ERROR_MESSAGE})
            if propagate_errors:
                raise

    def call(
        self, user_message: HumanMessage | str, session: ChatSession, stream_output: bool = False,
    ) -> AIMessage | None:
        final_message = None
        for event in self._run_turn(user_message, session):
            if event.type == "turn_complete":
                final_message = AIMessage(content=event.data["content"])
            if stream_output:
                self._print_event(event)
        return final_message

    @staticmethod
    def _print_event(event: AgentEvent) -> None:
        d = event.data
        if event.type == "reasoning_delta":
            print("Reasoning: ", d["text"], end="", flush=True)
        elif event.type == "text_delta":
            print(d["text"], end="", flush=True)
        elif event.type == "tool_start":
            print(f"\n[Running {d['name']}...]", flush=True)
        elif event.type == "tool_end":
            print(f"[Tool Output ({d['name']})]: {d['output']}", flush=True)
        elif event.type == "step_limit":
            print("\n[stopped: too many tool steps]", flush=True)


    def _agent_for_session(self, session: ChatSession) -> "AIAgent":
        selection = (self.provider.id, self.provider.model_id)
        if not session.model_override:
            session.provider_id, session.model = selection
            return self
        if (session.provider_id, session.model) == selection:
            return self
        agent = copy(self)
        agent.provider = get_provider(session.provider_id, session.model)
        agent.context_window = _provider_context_window(agent.provider)
        return agent

    @contextmanager
    def open_session(self, session_id: str) -> Iterator[tuple["AIAgent", ChatSession]]:
        lock = session_turn_lock(session_id)
        if not lock.acquire(blocking=False):
            raise SessionBusy("Another turn is running in this conversation.")
        try:
            session = load_session(session_id)
            if session is None:
                raise SessionNotFound(session_id)
            agent = self._agent_for_session(session)
            session.set_system_prompt(agent.system_prompt)
            yield agent, session
        finally:
            lock.release()

    def stream_chat(
        self, session_id: str, user_message: HumanMessage | str, user_message_id: str | None = None,
    ) -> Generator[AgentEvent, None, None]:
        try:
            with self.open_session(session_id) as (agent, session):
                yield from agent.call_events(user_message, session, user_message_id)
        except SessionBusy as exc:
            yield AgentEvent("error", {"message": str(exc)})
        except SessionNotFound:
            yield AgentEvent("error", {"message": "Session not found."})


    def _new_repl_session(self) -> ChatSession:
        session = create_session()
        session.agent_id = self.id
        session.provider_id, session.model = self.provider.id, self.provider.model_id
        session.set_system_prompt(self.system_prompt)
        session.save_session()
        return session

    def run(self, session_id: str | None = None) -> None:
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
            if command in {"exit", "quit"}:
                break

            try:
                if command == "/new":
                    session_id = self._new_repl_session().id
                    print(f"New chat: {session_id}")
                    continue

                with self.open_session(session_id) as (agent, session):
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
            except SessionBusy as exc:
                print(f"{exc} Retry when it finishes.")
            except SessionNotFound:
                print(f"Session '{session_id}' not found.")
                break
            except KeyboardInterrupt:
                print("\n[interrupted - call cancelled, session rolled back]")
            except Exception as exc:
                log.exception("call failed")
                print(f"\n[call failed: {exc} - rolled back, try again]")
