import os
import re
import unittest
from concurrent.futures import ThreadPoolExecutor
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from langchain_core.tools import ToolException
from pydantic import ValidationError

from myhernes.providers.base import ChatProvider
from myhernes.tools.memory import AgentMemoryTool
from myhernes.tools.plan import PlanTool
from myhernes.tools.utils.context import ToolContext, tool_context


class PrivateAgentToolsTests(unittest.TestCase):
    def setUp(self):
        storage = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, {"MYHERNES_TOOL_DATA_DIR": storage}))
        self.provider = Mock(spec=ChatProvider)
        self.memory = AgentMemoryTool()
        self.plan = PlanTool()

    def scope(self, agent_id: str, session_id: str):
        return tool_context(ToolContext(
            agent_id=agent_id, session_id=session_id, provider=self.provider, reasoning_effort="low",
        ))

    def test_memory_searches_across_chats_and_forgets_only_in_owner_scope(self):
        with self.scope("../researcher", "first"):
            saved = self.memory.invoke({"note": "Use Straße maps."})
        note_id = re.search(r"[a-f0-9]{32}", saved).group()

        with self.scope("other-agent", "first"):
            self.assertNotIn("Straße", self.memory.invoke({"action": "read"}))
            with self.assertRaisesRegex(ToolException, "No memory note"):
                self.memory.invoke({"action": "forget", "note_id": note_id})

        with self.scope("../researcher", "second"):
            results = self.memory.invoke({"action": "search", "query": "STRASSE"})
            self.assertIn(note_id, results)
            self.assertIn("Use Straße maps.", results)
            self.memory.invoke({"action": "forget", "note_id": note_id})
            self.assertNotIn(note_id, self.memory.invoke({"action": "read"}))

    def test_concurrent_memory_appends_survive_and_results_are_bounded(self):
        def save(number: int):
            with self.scope("researcher", f"chat-{number}"):
                return self.memory.invoke({"note": f"Concurrent note {number}"})

        with ThreadPoolExecutor(max_workers=4) as pool:
            saved = list(pool.map(save, range(6)))
        self.assertEqual(len(set(saved)), 6)

        with self.scope("researcher", "afterwards"):
            first = self.memory.invoke({"action": "search", "query": "concurrent", "limit": 3})
            second = self.memory.invoke({"action": "search", "query": "concurrent", "limit": 3, "offset": 3})
        self.assertIn("offset=3", first)
        self.assertEqual(len(re.findall(r"Concurrent note \d+", first)), 3)
        self.assertEqual(len(set(re.findall(r"Concurrent note \d+", first + second))), 6)

    def test_plan_isolated_by_conversation_and_agent(self):
        items = [{"task": "Read brief", "status": "completed"}, {"task": "Write findings"}]
        with self.scope("researcher", "first"):
            saved = self.plan.invoke({"action": "update", "items": items})
        self.assertIn("[x] Read brief", saved)

        for agent, session in [("researcher", "second"), ("writer", "first")]:
            with self.scope(agent, session):
                self.assertIn("no plan yet", self.plan.invoke({}))

        with self.scope("researcher", "first"):
            with self.assertRaises(ValidationError):
                self.plan.invoke({"action": "update", "items": [{"task": "Ignore me", "status": "invalid"}]})
            self.assertEqual(self.plan.invoke({}), "[x] Read brief\n[ ] Write findings")
            self.plan.invoke({"action": "update", "items": [{"task": "Deliver", "status": "in_progress"}]})
            self.assertEqual(self.plan.invoke({}), "[~] Deliver")

    def test_no_state_access_without_run_scope(self):
        with self.assertRaises(ToolException):
            self.memory.invoke({"action": "read"})
        with self.assertRaises(ToolException):
            self.plan.invoke({})
