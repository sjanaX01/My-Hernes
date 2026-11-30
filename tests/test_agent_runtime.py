import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage
from langchain_core.tools import tool

from myhernes.config import Settings
from myhernes.core.agent import AIAgent
from myhernes.providers.base import ChatProvider
from myhernes.core.session import ChatSession, load_session
from myhernes.tools.utils.registry import ToolRegistry
from myhernes.utils.chat_schema import chat_event


@tool
def double(number: int) -> str:
    """Double a number."""
    return str(number * 2)


class AgentRuntimeTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        storage = patch.object(Settings, "sessions_dir", temp.name)
        storage.start()
        self.addCleanup(storage.stop)
        self.provider = Mock(spec=ChatProvider)
        self.provider.invoke.return_value = AIMessage(content="A short title")
        self.provider.stream.return_value = iter([AIMessageChunk(content="Hello")])
        self.agent = AIAgent(
            id="test-agent", name="Test", title="", provider=self.provider,
            tools=ToolRegistry([double]), system_prompt="Be helpful.",
        )
        self.session = ChatSession("test-session")
        self.session.name = "Existing chat"

    def test_stream_preserves_ordered_reasoning_text_and_saved_history(self):
        self.provider.stream.return_value = iter([
            AIMessageChunk(content=[{"type": "reasoning", "reasoning": "Think", "signature": "signed"}]),
            AIMessageChunk(content=[{"type": "reasoning", "reasoning": " first"}]),
            AIMessageChunk(content="Hello"), AIMessageChunk(content=" there"),
        ])
        events = list(self.agent.call_evnets("Hi", self.session, userMessage_id="user-1"))
        for event in events:
            chat_event(event.type, event.data)
        self.assertEqual([event.type for event in events], [
            "message_start", "reasoning_delta", "reasoning_delta",
            "text_delta", "text_delta", "message_complete", "turn_complete",
        ])
        message = events[-2].data["message"]
        self.assertEqual(message["parts"], [
            {"type": "reasoning", "text": "Think first"},
            {"type": "text", "text": "Hello there"},
        ])
        saved = load_session(self.session.id)
        self.assertEqual(saved.messages[-2].id, "user-1")
        self.assertEqual(saved.messages[-1].id, message["id"])
        self.assertEqual(saved.messages[-1].content[0]["signature"], "signed")

    def test_tool_result_is_available_to_next_model_step(self):
        def stream(messages, **kwargs):
            if messages[-1].type == "human":
                yield AIMessageChunk(content="", tool_calls=[
                    {"name": "double", "args": {"number": 3}, "id": "tool-1"},
                ])
            else:
                self.assertEqual(messages[-1].type, "tool")
                self.assertEqual(messages[-1].content, "6")
                yield AIMessageChunk(content="The answer is 6.")

        self.provider.stream.side_effect = stream
        events = list(self.agent.call_evnets("Double 3", self.session))
        completed = [event.data["message"] for event in events if event.type == "message_complete"]
        self.assertEqual(completed[0]["parts"][-1], {
            "type": "tool", "id": "tool-1", "name": "double",
            "args": {"number": 3}, "output": "6", "status": "done",
        })
        self.assertEqual(events[-1].data["content"], "The answer is 6.")

    def test_unknown_tool_returns_error_and_agent_continues(self):
        self.provider.stream.side_effect = [
            iter([AIMessageChunk(content="", tool_calls=[
                {"name": "missing", "args": {}, "id": "tool-1"},
            ])]),
            iter([AIMessageChunk(content="That tool is unavailable.")]),
        ]
        with self.assertLogs("myhernes.tools.utils.registry", level="WARNING"):
            events = list(self.agent.call_evnets("Run it", self.session))
        tool_end = next(event for event in events if event.type == "tool_end")
        self.assertTrue(tool_end.data["is_error"])
        self.assertEqual(self.session.messages[-2].status, "error")
        self.assertEqual(events[-1].type, "turn_complete")

    def test_large_tool_output_is_capped_before_next_model_step(self):
        @tool
        def large_output() -> str:
            """Return a large tool result."""
            return "a" * 7000 + "b" * 7000

        self.agent.tools = ToolRegistry([large_output])
        self.provider.stream.side_effect = [
            iter([AIMessageChunk(content="", tool_calls=[
                {"name": "large_output", "args": {}, "id": "tool-1"},
            ])]),
            iter([AIMessageChunk(content="Done")]),
        ]
        events = list(self.agent.call_evnets("Run it", self.session))
        output = next(event.data["output"] for event in events if event.type == "tool_end")
        self.assertEqual(output, "a" * 6000 + "\n\n...[truncated 2000 chars]...\n\n" + "b" * 6000)
        self.assertEqual(self.session.messages[-2].content, output)

    def test_empty_stream_returns_error_and_rolls_back(self):
        self.provider.stream.return_value = iter([])
        original = list(self.session.messages)
        events = self.agent.call_evnets("Hi", self.session)
        self.assertEqual(next(events).type, "message_start")
        with self.assertLogs("myhernes.core.agent", level="ERROR"):
            error = next(events)
            self.assertEqual(error.data, {"message": "Model returned no output"})
            with self.assertRaisesRegex(RuntimeError, "Model returned no output"):
                next(events)
        self.assertEqual(self.session.messages, original)

    def test_failed_generation_rolls_back_without_saving(self):
        self.provider.stream.side_effect = RuntimeError("Provider unavailable")
        original = list(self.session.messages)
        events = self.agent.call_evnets("Hi", self.session)
        self.assertEqual(next(events).type, "message_start")
        with self.assertLogs("myhernes.core.agent", level="ERROR"):
            self.assertEqual(next(events).type, "error")
            with self.assertRaisesRegex(RuntimeError, "Provider unavailable"):
                next(events)
        self.assertEqual(self.session.messages, original)
        self.assertFalse((Path(self.session.storage_dir) / "test-session.json").exists())

    def test_cancelled_stream_rolls_back_partial_turn(self):
        original = list(self.session.messages)
        events = self.agent.call_evnets("Hi", self.session)
        next(events)
        self.assertEqual(next(events).type, "text_delta")
        events.close()
        self.assertEqual(self.session.messages, original)

    def test_title_failure_does_not_prevent_reply(self):
        self.session.name = ""
        self.provider.invoke.side_effect = RuntimeError("Title unavailable")
        with self.assertLogs("myhernes.core.agent", level="WARNING"):
            reply = self.agent.call(HumanMessage(content="Hi"), self.session)
        self.assertEqual(reply.content, "Hello")
        self.assertEqual(load_session(self.session.id).messages[-1].content, "Hello")

    def test_agent_can_reply_without_saved_identity(self):
        agent = AIAgent(provider=self.provider, tools=ToolRegistry())
        reply = agent.call("Hi", self.session)
        self.assertEqual(reply.content, "Hello")
        self.assertIsInstance(agent.id, str)
        self.assertTrue(agent.id)
