from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage

from myhernes.session import create_session, ChatSession
from myhernes.provider import ChatProvider
from myhernes.tools.utils.registry import ToolRegistry

import logging
log = logging.getLogger(__name__)

MAX_STEPS = 1000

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

    def _generate(self, messages) -> AIMessage:
        """One model call. Streams text to the screen, returns the complete message."""
        full: AIMessageChunk | None = None

        for chunk in self.provider.stream(messages, tools=self.tools.all()):
            text = text_of(chunk.content)
            if text:
                print(text, end="", flush=True)
            full = chunk if full is None else full + chunk      # merges text AND tool calls
            log.debug("usage: %s", getattr(full, "usage_metadata", None))
        if full is None:
            raise RuntimeError("Model returned no output")

        return AIMessage(content=text_of(full.content), tool_calls=full.tool_calls)

    def turn(self, user_message: str, session: ChatSession):
        session.messages.append(HumanMessage(content=user_message))
        agent_reply = None
        for _ in range(MAX_STEPS):
            agent_reply = self.provider.invoke(session.messages, tools=self.tools.all())
            session.messages.append(agent_reply)
            
            if not agent_reply.tool_calls:          # final answer, stop looping
                break;
            
            for call in agent_reply.tool_calls:
                result = self.tools.execute(call)
                session.messages.append(result)
                session.save_session()
                
        session.save_session()
        return agent_reply
    
    def run(self):
        session = create_session()
        while True:
            
            user_input = input("\nYou: ")
            if user_input.lower() in ["exit", "quit"]:
                break

            checkpoint = len(session.messages)
            session.messages.append(HumanMessage(content=user_input))

            try:
                print("Assistant: ", end="", flush=True)

                for _ in range(MAX_STEPS):
                    ai = self._generate(session.messages)
                    session.messages.append(ai)

                    if not ai.tool_calls:          # final answer, stop looping
                        break

                    for call in ai.tool_calls:
                        log.info("tool call: %s args=%s", call["name"], _short(call["args"]))
                        result = self.tools.execute(call)      # returns a ToolMessage
                        log.info("tool result: %s -> %s", call["name"], _short(result.content))
                        session.messages.append(result)
                        print(result.content)
                    # loop again: the model now sees the tool results
                else:
                    print("\n[stopped: too many tool steps]")

                session.save_session()
                print()

            except Exception as e:
                log.exception("turn failed, rolling back %d messages", len(session.messages) - checkpoint)
                del session.messages[checkpoint:]    # undo the broken turn
                raise