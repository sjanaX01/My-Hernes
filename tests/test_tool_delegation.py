import json
import unittest
from threading import Barrier, BoundedSemaphore, Event
from unittest.mock import Mock, patch

from langchain_core.messages import AIMessage
from langchain_core.tools import ToolException
from pydantic import ValidationError

from myhernes.providers.base import ChatProvider
from myhernes.tools.delegation import DelegateTasksTool
from myhernes.tools.utils.context import ToolContext, require_tool_context, tool_context


class DelegationToolTests(unittest.TestCase):
    def setUp(self):
        self.provider = Mock(spec=ChatProvider)
        self.context = ToolContext(
            agent_id="test-agent", session_id="test-session",
            provider=self.provider, reasoning_effort="medium",
        )
        self.tool = DelegateTasksTool()

    def delegate(self, *tasks):
        with tool_context(self.context):
            return json.loads(self.tool.invoke({"tasks": list(tasks)}))["tasks"]

    def test_runs_distinct_model_only_briefs_concurrently_and_keeps_input_order(self):
        all_started = Barrier(3)

        def answer(messages, *, tools, reasoning_effort):
            self.assertEqual([message.type for message in messages], ["system", "human"])
            self.assertEqual(tools, ())
            self.assertEqual(reasoning_effort, "medium")
            with self.assertRaises(ToolException):
                require_tool_context()
            all_started.wait(timeout=3)
            return AIMessage(content=f"Result for {messages[-1].content}.")

        self.provider.invoke.side_effect = answer
        self.assertEqual(self.delegate("Write", "Review", "Summarize"), [
            {"task": 1, "status": "completed", "output": "Result for Write."},
            {"task": 2, "status": "completed", "output": "Result for Review."},
            {"task": 3, "status": "completed", "output": "Result for Summarize."},
        ])
        self.assertEqual(self.provider.invoke.call_count, 3)

    def test_isolates_provider_failure_from_success_and_hides_details(self):
        def answer(messages, **kwargs):
            if messages[-1].content == "Fail":
                raise RuntimeError("private provider diagnostics")
            return AIMessage(content=[
                {"type": "reasoning", "reasoning": "private model reasoning"},
                {"type": "text", "text": "Visible result."},
            ])

        self.provider.invoke.side_effect = answer
        self.assertEqual(self.delegate("Fail", "Succeed"), [
            {"task": 1, "status": "error", "output": "The delegated model could not complete this task."},
            {"task": 2, "status": "completed", "output": "Visible result."},
        ])

    def test_does_not_execute_child_tool_requests(self):
        self.provider.invoke.return_value = AIMessage(
            content="Let me use a tool.",
            tool_calls=[{"name": "delegate_tasks", "args": {"tasks": ["Retry"]}, "id": "child-1"}],
        )
        self.assertEqual(self.delegate("Summarize")[0]["status"], "error")
        self.assertEqual(self.provider.invoke.call_count, 1)

    def test_timeout_keeps_concurrency_slot_until_provider_returns(self):
        entered = Event()
        release = Event()
        slots = BoundedSemaphore(1)

        def blocked(*args, **kwargs):
            entered.set()
            release.wait(timeout=3)
            return AIMessage(content="Late reply")

        self.provider.invoke.side_effect = blocked
        with (
            patch("myhernes.tools.delegation._TASK_SLOTS", slots),
            patch("myhernes.tools.delegation._DELEGATION_TIMEOUT", 0.15),
        ):
            try:
                self.assertEqual(self.delegate("Too slow")[0]["status"], "timeout")
                self.assertTrue(entered.is_set())
                with self.assertRaisesRegex(ToolException, "busy"):
                    self.delegate("Still occupied")
                self.assertEqual(self.provider.invoke.call_count, 1)
            finally:
                release.set()

            self.assertTrue(slots.acquire(timeout=2))
            slots.release()
            self.provider.invoke.side_effect = None
            self.provider.invoke.return_value = AIMessage(content="Ready.")
            self.assertEqual(self.delegate("Try again")[0]["status"], "completed")

    def test_turn_budget_covers_multiple_tool_calls(self):
        self.provider.invoke.return_value = AIMessage(content="Finished.")
        self.delegate("First", "Second")
        with self.assertRaisesRegex(ToolException, "limit of three"):
            self.delegate("Third", "Fourth")
        self.delegate("Third")
        self.assertEqual(self.provider.invoke.call_count, 3)

    def test_rejected_batch_releases_partial_reservation_and_preserves_budget(self):
        slots = BoundedSemaphore(2)
        self.provider.invoke.return_value = AIMessage(content="Finished.")
        with patch("myhernes.tools.delegation._TASK_SLOTS", slots):
            with self.assertRaisesRegex(ToolException, "busy"):
                self.delegate("One", "Two", "Three")
            self.provider.invoke.assert_not_called()
            self.assertEqual(len(self.delegate("One", "Two")), 2)
            self.assertEqual(self.delegate("Three")[0]["status"], "completed")

    def test_large_replies_fit_in_the_parent_tool_result(self):
        self.provider.invoke.return_value = AIMessage(content="a" + chr(10).join("\\" for _ in range(5000)) + "b")
        with tool_context(self.context):
            response = self.tool.invoke({"tasks": ["One", "Two", "Three"]})
        self.assertLess(len(response), 12_000)
        self.assertTrue(all(item["output"].endswith("[truncated]") for item in json.loads(response)["tasks"]))

    def test_rejects_empty_oversized_and_unscoped_inputs(self):
        with self.assertRaises(ToolException):
            self.tool.invoke({"tasks": ["Needs a run"]})
        for tasks in ([], ["  "], ["a" * 4001], ["one", "two", "three", "four"]):
            with self.subTest(length=len(tasks)), self.assertRaises(ValidationError):
                self.delegate(*tasks)
        self.provider.invoke.assert_not_called()
