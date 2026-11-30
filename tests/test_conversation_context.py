import json
import os
import sqlite3
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import ToolException

import main
from api.v1 import api
from myhernes.config import Settings
from myhernes.core.agent import AIAgent
from myhernes.core.context import ContextLimitExceeded, ConversationContext, estimate_message_tokens
from myhernes.core.session import ChatSession, load_session
from myhernes.tools import files
from myhernes.tools.history import ConversationHistoryTool
from myhernes.tools.memory import AgentMemoryTool, add_memory, essential_memory, list_memory
from myhernes.tools.utils.context import AgentWorkspace, ToolContext, tool_context
from myhernes.tools.utils.registry import ToolRegistry


class ContextTests(unittest.TestCase):
    def test_compaction_preserves_live_attachments_tool_pairs_and_saved_history(self):
        old = [
            HumanMessage(content="Original request: build a library"),
            AIMessage(content="An earlier answer " * 450),
        ]
        current = HumanMessage(content=[
            {"type": "text", "text": "Continue."},
            {"type": "image", "base64": "a" * 50_000, "mime_type": "image/png"},
        ])
        tool_call = AIMessage(content="", tool_calls=[{"name": "work", "args": {}, "id": "call-1"}])
        result = ToolMessage(content="Result for the live turn", tool_call_id="call-1")
        history = [SystemMessage(content="Act as my editor."), *old, current, tool_call, result]
        selection = ConversationContext(model_window=4096).build(history)
        self.assertEqual(selection.omitted_history_messages, 2)
        self.assertLessEqual(selection.estimated_input_tokens, selection.input_budget)
        self.assertIn("Original request", selection.messages[1].content[0]["text"])
        self.assertEqual(selection.messages[1].content[1:], current.content)
        self.assertEqual(selection.messages[-2:], [tool_call, result])
        self.assertEqual(history[1:3], old)
        self.assertTrue(estimate_message_tokens(current) < 2200)

    def test_active_tools_compact_as_complete_exchanges(self):
        messages = [HumanMessage(content="Check these reports")]
        for number in range(5):
            call_id = f"call-{number}"
            messages.extend([
                AIMessage(content="", tool_calls=[{"name": "work", "args": {}, "id": call_id}]),
                ToolMessage(content="x" * 900, tool_call_id=call_id),
            ])
        selection = ConversationContext(model_window=1400).build(messages)
        self.assertLessEqual(selection.estimated_input_tokens, selection.input_budget)
        self.assertLess(len(selection.messages[2].content), len(messages[2].content))
        self.assertEqual(selection.messages[-2:], messages[-2:])
        calls = [call["id"] for item in selection.messages if isinstance(item, AIMessage)
                 for call in item.tool_calls]
        self.assertEqual(calls, [item.tool_call_id for item in selection.messages if isinstance(item, ToolMessage)])
        self.assertLessEqual(selection.estimated_input_tokens, selection.input_budget)

    def test_oversized_current_input_fails_before_provider_streams(self):
        context = ConversationContext(model_window=1024)
        current = HumanMessage(content="x" * 10000)
        with self.assertRaises(ContextLimitExceeded):
            context.validate_request(None, current)


class IndependentAgentTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {"MYHERNES_TOOL_DATA_DIR": str(self.root / "tools")}))
        self.enterContext(patch.object(Settings, "sessions_dir", str(self.root / "sessions")))
        self.provider = Mock()
        self.provider.stream.side_effect = lambda *args, **kwargs: iter([AIMessageChunk(content="Done.")])

    def scope(self, identifier, shared=False, history=()):
        return tool_context(ToolContext(
            identifier, "test-chat", self.provider, "low",
            workspace=AgentWorkspace(identifier, shared), history=history,
        ))

    def test_private_and_opt_in_shared_files_use_separate_roots(self):
        reader, writer = files.ReadFileTool(), files.WriteFileTool()
        with self.scope("agent-a", shared=True):
            writer.invoke({"path": "private.txt", "content": "private A"})
            writer.invoke({"path": "@shared/shared.txt", "content": "shared"})
            private = AgentWorkspace("agent-a").root() / "private.txt"

        with self.scope("agent-b"):
            writer.invoke({"path": "private.txt", "content": "private B"})
            self.assertIn("private B", reader.invoke({"path": "private.txt"}))
            self.assertNotIn("shared.txt", files.FindFilesTool().invoke({"pattern": "**/*.txt"}))
            for path in (str(private), "@shared/shared.txt", "../agent-a/private.txt"):
                with self.subTest(path=path), self.assertRaises(ToolException):
                    reader.invoke({"path": path})

        with self.scope("agent-b", shared=True):
            self.assertIn("shared", reader.invoke({"path": "@shared/shared.txt"}))
            self.assertIn("shared.txt", files.SearchFilesTool().invoke({"path": "@shared", "pattern": "shared"}))

    def test_agent_input_retains_saved_history_and_isolates_essential_memory(self):
        add_memory("agent-a", "Visible in A", "essential")
        add_memory("agent-a", "Search only")
        add_memory("agent-b", "Private to B", "essential")
        agent = AIAgent(self.provider, ToolRegistry([AgentMemoryTool()]), id="agent-a",
                        system_prompt="Use A's current instructions.", context_window=1024)
        session = ChatSession("test-session")
        session.name = "Existing chat"
        archived = HumanMessage(id="old", content="Original request " + "x" * 5000)
        session.messages.extend([archived, AIMessage(content="Previous answer")])

        with self.assertLogs("myhernes.core.agent", level="WARNING"):
            list(agent.call_evnets("New request", session, userMessage_id="new"))
        sent = self.provider.stream.call_args.args[0]
        self.assertEqual(sent[0].content, "Use A's current instructions.")
        reference = sent[1].text
        self.assertIn("Visible in A", reference)
        self.assertNotIn("Private to B", reference)
        self.assertNotIn("Search only", reference)
        self.assertNotIn(archived, sent)
        saved = load_session(session.id)
        self.assertEqual(saved.agent_id, "agent-a")
        self.assertEqual(saved.messages[1], archived)
        with self.assertRaisesRegex(ValueError, "another agent"):
            AIAgent(self.provider, ToolRegistry(), id="agent-b").call("Continue", saved)
        with self.scope("agent-a", history=tuple(saved.messages)):
            self.assertIn("old", ConversationHistoryTool().invoke({"action": "search", "query": "Original request"}))
        with self.scope("agent-b"):
            self.assertNotIn("old", ConversationHistoryTool().invoke({"action": "search", "query": "Original request"}))

    def test_existing_memory_notes_migrate_without_becoming_essential(self):
        path = self.root / "tools" / "memory.sqlite3"
        path.parent.mkdir()
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("CREATE TABLE notes(note_id TEXT PRIMARY KEY, agent_id TEXT, note TEXT, created_at TEXT)")
            db.execute("INSERT INTO notes VALUES ('legacy', 'agent-a', 'Old note', '2026-01-01 00:00:00')")
        notes, _ = list_memory("agent-a")
        self.assertEqual(notes[0].inclusion, "searchable")
        self.assertEqual(notes[0].note, "Old note")
        self.assertEqual(essential_memory("agent-a"), [])


class AgentManagementTests(unittest.TestCase):
    def test_workspace_and_memory_endpoints_check_agent_and_note_ownership(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {
            "MYHERNES_TOOL_DATA_DIR": str(root / "tools"),
            "MYHERNES_API_TOKEN": "isolated-context-test-token-fit-for-workspace",
        }))
        agent_path = root / "agent.json"
        agent_path.write_text(json.dumps({"agent": [
            {"id": key, "name": key, "provider": "test", "model": "test", "tools": ["memory"]}
            for key in ("agent-a", "agent-b")
        ]}), encoding="utf-8")
        self.enterContext(patch.object(main, "AGENT_PATH", agent_path))
        client = TestClient(api.app, headers={"Authorization": "Bearer isolated-context-test-token-fit-for-workspace"})
        self.addCleanup(client.close)

        a, b = "/v1/agents/agent-a", "/v1/agents/agent-b"
        private_a = client.get(a + "/workspace").json()
        self.assertIsNone(private_a["shared_path"])
        self.assertNotEqual(private_a["private_path"], client.get(b + "/workspace").json()["private_path"])
        patched = client.patch(a, json={"allow_shared_workspace": True})
        self.assertEqual(patched.status_code, 200, patched.text)
        self.assertIsNotNone(client.get(a + "/workspace").json()["shared_path"])
        self.assertIsNone(client.get(b + "/workspace").json()["shared_path"])

        memory = client.post(a + "/memory", json={"note": "Private note"}).json()
        suffix = "/memory/" + memory["note_id"]
        body = {"note": "Edited", "inclusion": "essential"}
        self.assertEqual(client.patch(b + suffix, json=body).status_code, 404)
        self.assertEqual(client.delete(b + suffix).status_code, 404)
        self.assertEqual(client.get(b + "/memory").json()["notes"], [])
        self.assertEqual(client.patch(a + suffix, json=body).json()["inclusion"], "essential")
        self.assertEqual(essential_memory("agent-a"), ["Edited"])
        self.assertEqual(client.delete(a + suffix).status_code, 204)
        self.assertEqual(client.get(a + "/memory").json()["notes"], [])
