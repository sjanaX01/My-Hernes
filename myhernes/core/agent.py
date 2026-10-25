from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage, ToolMessage
from myhernes.session import create_session, ChatSession
from myhernes.provider import ChatProvider
from myhernes.tools.utils.registry import ToolRegistry

import logging
log = logging.getLogger(__name__)

MAX_STEPS = 15

def _short(obj, n=200) -> str:
    s = str(obj)
    return s if len(s) <= n else s[:n] + f"...(+{len(s) - n})"

def text_of(content) -> str:
    """content can be a str or a list of blocks."""
    if isinstance(content, str):
        return content
    return "".join(b.get("text", "") if isinstance(b, dict) else str(b) for b in content)


class AIAgent:
    def __init__(self, provider: ChatProvider, tools: ToolRegistry):
        self.provider = provider
        self.tools = tools

    def _generate(self, messages, stream_output=False) -> AIMessage:
        """One model call. Streams text to the screen; if the stream dies
        mid-answer, marks the printed output instead of leaving a half-answer
        that looks like a complete reply."""
        full: AIMessageChunk | None = None

        try:
            for chunk in self.provider.stream(messages, tools=self.tools.all()):
                text = text_of(chunk.content)
                if text and stream_output:
                    print(text, end="", flush=True)
                full = chunk if full is None else full + chunk      # merges text AND tool calls
                log.debug("usage: %s", getattr(full, "usage_metadata", None))
        except BaseException:
            if stream_output and full is not None:
                print("\n[stream interrupted — this output was rolled back]", flush=True)
            elif stream_output:
                print("[stream interrupted]", flush=True)
            raise

        if full is None:
            raise RuntimeError("Model returned no output")

        # keep usage for the per-turn usage log in turn()
        usage = getattr(full, "usage_metadata", None)
        return AIMessage(content=text_of(full.content), tool_calls=full.tool_calls, usage_metadata=usage)

    def turn(self, user_message: str, session: ChatSession, stream_output: bool = False):
        """Processes a single user turn, handling tool calls iteratively.

        Self-cleaning: on any failure (including Ctrl+C) the session is
        rolled back to the pre-turn state, then the exception propagates —
        so direct callers never keep orphaned messages either.
        """
        session.messages.append(HumanMessage(content=user_message))
        checkpoint = len(session.messages)          # before this turn's model/tool output
        agent_reply = None

        try:
            for step in range(MAX_STEPS):
                agent_reply = self._generate(session.messages, stream_output=stream_output)
                session.messages.append(agent_reply)

                if not agent_reply.tool_calls:          # final answer, stop looping
                    break

                for call in agent_reply.tool_calls:
                    log.info("tool call: %s args=%s", call["name"], _short(call["args"]))
                    try:
                        result = self.tools.execute(call)
                    except Exception as e:
                        log.exception("Tool execution failed: %s", call["name"])
                        # Return error message to LLM so it can recover
                        result = ToolMessage(content=f"Error executing tool: {e}",
                                             tool_call_id=call["id"], name=call["name"])

                    log.info("tool result: %s -> %s", call["name"], _short(result.content))
                    session.messages.append(result)
                    if stream_output:
                        print(f"\n[Tool Output ({call['name']})]: {result.content}")
            else:
                log.warning("Reached MAX_STEPS (%d) without final answer", MAX_STEPS)
                if stream_output:
                    print("\n[stopped: too many tool steps]")
                # leave a note so the NEXT turn knows this one was cut short
                session.messages.append(HumanMessage(
                    content=f"[system note: the previous turn stopped after {MAX_STEPS} "
                            f"tool steps; some work may be unfinished.]"))
        except BaseException:
            log.exception("turn failed, rolling back %d messages", len(session.messages) - checkpoint)
            del session.messages[checkpoint:]    # undo this whole turn, incl. the user message
            raise

        usage = getattr(agent_reply, "usage_metadata", None) if agent_reply else None
        if usage:
            log.info("turn usage: in=%s out=%s total=%s",
                     usage.get("input_tokens"), usage.get("output_tokens"), usage.get("total_tokens"))

        session.save_session()
        return agent_reply

    def run(self):
        """Interactive REPL loop."""
        session = create_session()
        while True:
            try:
                user_input = input("\nYou: ")
            except EOFError:
                print()
                log.info("stdin closed, exiting")
                break                       # Ctrl+D / piped-input end: clean exit
            except KeyboardInterrupt:
                print("^C")                 # Ctrl+C on a prompt: cancel the line, keep the REPL
                continue

            if user_input.lower() in ["exit", "quit"]:
                break

            try:
                print("Assistant: ", end="", flush=True)
                self.turn(user_input, session, stream_output=True)
                print()
            except KeyboardInterrupt:       # Ctrl+C mid-turn: turn() already rolled back
                print("\n[interrupted — turn cancelled, session rolled back]")
            except Exception as e:
                log.exception("turn failed")
                print(f"\n[turn failed: {e} — rolled back, try again]")
