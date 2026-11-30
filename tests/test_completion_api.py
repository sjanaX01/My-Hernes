import json
import asyncio
import time
from threading import Event
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage, ToolMessage

from api.v1 import api
from myhernes.config import Settings
from myhernes.config import config
from myhernes.gateway import telegram
import main
from myhernes.core.session import load_session, session_turn_lock
from myhernes.providers.base import ChatProvider


class CompletionApiTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(api.app, "middleware_stack", None))
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.agent_path = Path(temp.name) / "agents" / "agent.json"
        self.agent_path.parent.mkdir()
        self.tool_data_path = Path(temp.name) / "tool-data"
        provider = Mock(spec=ChatProvider)
        self.provider = provider
        provider.invoke.return_value = AIMessage(content="A greeting")
        provider.stream.side_effect = lambda *args, **kwargs: iter([
            AIMessageChunk(content="Hello "), AIMessageChunk(content="there"),
        ])
        spec = Mock(models=[])
        spec.is_configured.return_value = True
        for item in [
            patch.object(Settings, "sessions_dir", temp.name),
            patch.object(api, "SESSION_DIRECTORY", Path(temp.name)),
            patch.object(main, "AGENT_PATH", self.agent_path),
            patch.object(api.provider_registry, "get_class", return_value=spec),
            patch.object(api.provider_registry, "get", return_value=provider),
        ]:
            item.start()
            self.addCleanup(item.stop)
        key_patch = patch.dict("os.environ", {
            "MYHERNES_API_TOKEN": "unit-test-token-that-never-leaves-tests",
            "MYHERNES_TOOL_DATA_DIR": str(self.tool_data_path),
        })
        key_patch.start()
        self.addCleanup(key_patch.stop)
        self.client = TestClient(api.app, headers={"Authorization": "Bearer unit-test-token-that-never-leaves-tests"}, raise_server_exceptions=False)
        self.addCleanup(self.client.close)
        self.payload = {
            "id": "user-1", "provider_id": "local_test", "model_id": "test-model",
            "content": [{"type": "text", "text": "Hi"}],
        }

    def test_telegram_owner_switches_models_and_receives_one_saved_turn(self):
        self.enterContext(patch.object(config, "directory", self.agent_path.parent / "private"))
        config.set("telegram", {"owner_id": 73, "token": "123:fixture"})
        catalog = {"providers": [{"provider_id": "local_test", "configured": True, "models": [
            {"id": "test-model"},
        ]}]}
        self.enterContext(patch.dict(api._PROVIDERS_CACHE, data=catalog, timestamp=time.time()))
        drained = Event()
        delivered = []
        def transport(token, method, payload):
            if method == "sendMessage":
                self.assertEqual(payload["chat_id"], 73)
                delivered.append(payload["text"])
                return {}
            if payload["offset"] == 0:
                return [
                    {"update_id": i, "message": {"message_id": i, "from": {"id": sender},
                     "chat": {"type": kind, "id": sender}, "text": text}}
                    for i, (sender, kind, text) in enumerate([
                        (11, "private", "unauthorized"), (73, "group", "group message"),
                        (73, "private", "/model local_test test-model"), (73, "private", "/settings"),
                        (73, "private", "Hello!"),
                    ], 1)
                ]
            drained.set()
            return []

        async def exercise():
            worker = asyncio.create_task(telegram.poll(api.app, "unit-test-token-that-never-leaves-tests"))
            try:
                self.assertTrue(await asyncio.to_thread(drained.wait, 10))
            finally:
                worker.cancel()
                await asyncio.gather(worker, return_exceptions=True)
        from myhernes.providers.base import ModelInfo
        catalog["providers"][0]["models"] = [ModelInfo(id="test-model", name="Test")]
        with patch.object(telegram, "telegram_call", side_effect=transport):
            asyncio.run(exercise())
        self.assertEqual(len(delivered), 3)
        self.assertIn("local_test / test-model", delivered[1])
        self.assertEqual(delivered[-1], "Hello there")
        self.assertEqual(config.get("telegram")["offset"], 6)
        session_id = self.client.get("/v1/sessions").json()["sessions"][0]["session_id"]
        saved = load_session(session_id)
        self.assertEqual((saved.provider_id, saved.model), ("local_test", "test-model"))
        self.assertEqual([m.id for m in saved.messages if m.type == "human"], ["telegram-123-73-5"])

    def test_agent_tools_run_and_artifact_is_downloadable_after_reload(self):
        names = ["memory", "plan", "delegate_tasks", "create_artifact"]
        catalog = self.client.get("/v1/tools").json()["tools"]
        self.assertTrue(set(names).issubset({item["name"] for item in catalog if not item["default_enabled"]}))
        saved = self.client.post("/v1/create_agent", json={
            "name": "Fixture worker", "provider": "local_test", "model": "test-model", "tools": names,
        })
        saved.raise_for_status()
        agent_id = saved.json()["id"]
        calls = [
            ("memory", {"action": "append", "note": "User prefers brief reports."}),
            ("plan", {"action": "update", "items": [{"task": "Write the report", "status": "completed"}]}),
            ("delegate_tasks", {"tasks": ["Summarize A", "Summarize B"]}),
            ("create_artifact", {"filename": "report.md", "content": "A test report.\n"}),
        ]

        def provider_stream(messages, **kwargs):
            self.assertEqual([tool.name for tool in kwargs["tools"]], names)
            if messages[-1].type != "tool":
                yield AIMessageChunk(content="", tool_calls=[
                    {"type": "tool_call", "name": name, "args": arguments, "id": name}
                    for name, arguments in calls
                ])
            else:
                yield AIMessageChunk(content="The report is ready.")

        self.provider.stream.side_effect = provider_stream
        self.provider.invoke.side_effect = lambda messages, **kwargs: AIMessage(content=messages[-1].content)
        response = self.client.post("/v1/completion/stream", json={**self.payload, "agent_id": agent_id})
        response.raise_for_status()
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: {")]
        ends = [event["data"] for event in events if event["type"] == "tool_end"]
        self.assertEqual([event["name"] for event in ends], names)
        self.assertTrue(all(not event["is_error"] for event in ends))
        self.assertEqual(json.loads(ends[2]["output"])["tasks"][1]["output"], "Summarize B")

        artifact = json.loads(ends[3]["output"])
        path = "/v1/artifacts/" + artifact["id"]
        self.assertEqual(self.client.get(path, headers={"Authorization": ""}).status_code, 401)
        self.assertEqual(self.client.get("/v1/artifacts/" + "f" * 32).status_code, 404)
        download = self.client.get(path)
        download.raise_for_status()
        self.assertEqual(download.content, b"A test report.\n")
        self.assertEqual(download.headers["content-type"], "application/octet-stream")
        self.assertIn("report.md", download.headers["content-disposition"])
        self.assertEqual(download.headers["x-content-type-options"], "nosniff")

        session = self.client.get("/v1/sessions/" + events[0]["data"]["session_id"]).json()
        self.assertEqual(session["agent_id"], agent_id)
        parts = [part for message in session["messages"] for part in message["parts"]]
        self.assertTrue(any(part.get("output") == ends[3]["output"] for part in parts))

    def test_startup_loads_the_roster_without_starting_a_provider(self):
        with patch.object(api.provider_registry, "get", side_effect=AssertionError("Provider started on boot")):
            with TestClient(api.app, headers=self.client.headers) as client:
                registry = client.get("/v1/agent-registry").json()
                default = registry["agents"][0]
                self.assertEqual(default["id"], registry["default_agent_id"])
                self.assertEqual(default["id"], registry["built_in_agent_id"])
                self.assertEqual(default["name"], "MyHernes")
        self.assertEqual(json.loads(self.agent_path.read_text(encoding="utf-8"))["agent"], [default])

    def create_bot(self, name):
        response = self.client.post("/v1/create_agent", json={
            "name": name, "provider": "local_test", "model": "test-model", "tools": [],
        })
        response.raise_for_status()
        return response.json()["id"]

    def test_deleting_bot_resets_default_and_preserves_saved_chat(self):
        built_in = self.client.get("/v1/agent-registry").json()["built_in_agent_id"]
        bot = self.create_bot("Temporary bot")
        self.client.put("/v1/agent-registry/default", json={"agent_id": bot}).raise_for_status()
        primary_url = f"/v1/agents/{bot}/primary-session"
        session_id = self.client.put(primary_url).json()["session_id"]
        session = load_session(session_id)
        session.messages.extend([HumanMessage(content="Keep this chat"), AIMessage(content="Saved reply")])
        session.save_session()
        session_url = f"/v1/sessions/{session_id}"
        saved = self.client.get(session_url).json()

        response = self.client.delete(f"/v1/agents/{bot}")
        self.assertEqual(response.json(), {"default_agent_id": built_in})
        registry = self.client.get("/v1/agent-registry").json()
        self.assertEqual(registry["default_agent_id"], built_in)
        self.assertEqual([agent["id"] for agent in registry["agents"]], [built_in])
        self.assertEqual(self.client.get(session_url).json(), saved)
        self.assertEqual(self.client.put(primary_url).status_code, 404)
        self.assertEqual(self.client.delete(f"/v1/agents/{built_in}").status_code, 409)

    def test_primary_thread_is_stable_and_fresh_sessions_are_saved_per_bot(self):
        first, second = self.create_bot("First bot"), self.create_bot("Second bot")
        primary_url = f"/v1/agents/{first}/primary-session"
        with ThreadPoolExecutor(max_workers=2) as executor:
            opened = list(executor.map(lambda _: self.client.put(primary_url).json(), range(2)))
        first_id = opened[0]["session_id"]
        self.assertEqual(opened[1]["session_id"], first_id)
        self.assertTrue(opened[0]["is_primary"])
        other = self.client.put(f"/v1/agents/{second}/primary-session").json()
        self.assertNotEqual(first_id, other["session_id"])

        fresh = self.client.post(f"/v1/agents/{first}/sessions")
        self.assertEqual(fresh.status_code, 201)
        fresh_id = fresh.json()["session_id"]
        empty = self.client.get(f"/v1/sessions/{fresh_id}").json()
        self.assertEqual((empty["agent_id"], empty["messages"], empty["is_primary"]), (first, [], False))
        self.provider.stream.assert_not_called()

        for number in range(2):
            self.client.post("/v1/completion", json={
                "session_id": first_id, "text": f"Message {number}",
            }).raise_for_status()
        self.assertEqual(len(self.client.put(primary_url).json()["messages"]), 4)
        self.assertEqual(self.client.get(f"/v1/sessions/{fresh_id}").json()["messages"], [])
        self.assertEqual(self.client.delete(f"/v1/sessions/{first_id}").status_code, 409)
        for bot, expected in [(first, {first_id, fresh_id}), (second, {other["session_id"]})]:
            data = self.client.get("/v1/sessions", params={"agent_id": bot}).json()
            self.assertEqual({row["session_id"] for row in data["sessions"]}, expected)

    def test_branch_uses_inclusive_saved_snapshot_and_keeps_tool_results(self):
        bot = self.create_bot("Branch bot")
        source_id = self.client.put(f"/v1/agents/{bot}/primary-session").json()["session_id"]
        source = load_session(source_id)
        source.messages.extend([
            HumanMessage(id="first", content="Copy this"),
            AIMessage(content="Tool answer", tool_calls=[{"name": "lookup", "args": {}, "id": "lookup-1"}]),
            ToolMessage(content="Saved tool result", tool_call_id="lookup-1"),
            AIMessage(id="later", content="Do not copy this"),
            HumanMessage(id="second", content="Keep this private to the source"),
            AIMessage(id="last", content="Second answer"),
        ])
        source.compacted_through, source.context_summary = 5, "Summary includes the excluded answer"
        source.pending_turns["interrupted"] = "receipt"
        source.save_session()
        source_url = f"/v1/sessions/{source_id}"
        saved = self.client.get(source_url).json()
        legacy_message_id = saved["messages"][1]["id"]
        response = self.client.post(source_url + "/branch", json={"message_id": legacy_message_id})
        self.assertEqual(response.status_code, 201)
        branch_id = response.json()["session_id"]
        branch_url = f"/v1/sessions/{branch_id}"
        branch = self.client.get(branch_url).json()
        self.assertEqual(branch["messages"], saved["messages"][:2])
        self.assertEqual(branch["messages"][1]["parts"][-1]["output"], "Saved tool result")
        self.assertEqual(branch["branched_from"], {"session_id": source_id, "message_id": legacy_message_id})
        self.assertEqual(load_session(branch_id).context_summary, "")
        self.assertEqual(load_session(branch_id).pending_turns, {})
        self.assertEqual(self.client.post(source_url + "/branch", json={"message_id": "absent"}).status_code, 404)
        with session_turn_lock(source_id):
            self.client.post("/v1/completion", json={"session_id": branch_id, "text": "Follow the branch"}).raise_for_status()
        self.assertEqual(len(self.client.get(branch_url).json()["messages"]), 4)
        self.assertEqual(self.client.get(source_url).json(), saved)

    def test_automatic_and_manual_compaction_feed_summary_without_removing_history(self):
        bot = self.create_bot("Compaction bot")
        primary_url = f"/v1/agents/{bot}/primary-session"
        session_id = self.client.put(primary_url).json()["session_id"]
        url = f"/v1/sessions/{session_id}"
        self.provider.invoke.return_value = AIMessage(content="Project name is Cedar.")
        with patch.object(api, "_cached_context_window", return_value=1024):
            first = "Project name is Cedar. " + "x" * 1500
            for text in [first, "Continue. " + "y" * 1200]:
                self.client.post("/v1/completion", json={"session_id": session_id, "text": text}).raise_for_status()
            self.assertEqual(load_session(session_id).context_summary, "Project name is Cedar.")
            self.assertTrue(any("Project name is Cedar" in str(item.content) for item in self.provider.stream.call_args.args[0]))
            self.assertFalse(any(first in str(item.content) for item in self.provider.stream.call_args.args[0]))
            history = self.client.get(url).json()["messages"]
            self.assertEqual((len(history), history[0]["content"]), (4, first))
            self.assertEqual(self.client.post(url + "/compact").json(), {"compacted": False})

            new_id = self.client.post(f"/v1/agents/{bot}/sessions").json()["session_id"]
            self.client.post("/v1/completion", json={"session_id": new_id, "text": "Start with Cedar"}).raise_for_status()
            new_url = f"/v1/sessions/{new_id}"
            before = self.client.get(new_url).json()["messages"]
            self.assertEqual(self.client.post(new_url + "/compact").json(), {"compacted": True})
            self.assertEqual(self.client.get(new_url).json()["messages"], before)
            branch_id = self.client.post(new_url + "/branch", json={"message_id": before[-1]["id"]}).json()["session_id"]
            self.assertEqual(load_session(branch_id).context_summary, "Project name is Cedar.")

    def test_default_change_only_applies_to_new_chats_and_migrates_legacy_chats(self):
        old = self.client.post("/v1/completion", json=self.payload)
        old.raise_for_status()
        first = old.json()
        built_in = first["agent_id"]

        saved, _ = api.session_store.read(api.SESSION_DIRECTORY, first["session_id"])
        saved.pop("agent_id")
        saved.pop("model_override")
        api.session_store.save(api.SESSION_DIRECTORY, saved)

        favorite = self.client.post("/v1/create_agent", json={
            "name": "Custom default", "provider": "local_test", "model": "custom-model", "tools": ["memory"],
        })
        favorite.raise_for_status()
        selected_id = favorite.json()["id"]
        self.assertEqual(self.client.put("/v1/agent-registry/default", json={"agent_id": "missing"}).status_code, 404)
        chosen = self.client.put("/v1/agent-registry/default", json={"agent_id": selected_id})
        self.assertEqual(chosen.json(), {"default_agent_id": selected_id})
        self.assertEqual(main.read_agent_registry()["default_agent_id"], selected_id)

        continued = self.client.post("/v1/completion", json={
            "session_id": first["session_id"], "content": self.payload["content"],
        })
        continued.raise_for_status()
        self.assertEqual(continued.json()["agent_id"], built_in)
        self.assertEqual(continued.json()["model"], "test-model")
        history = self.client.get(f"/v1/sessions/{first['session_id']}").json()
        self.assertEqual(history["agent_id"], built_in)
        self.assertTrue(history["model_override"])
        self.assertEqual(history["messages"][1]["id"], first["id"])
        self.assertEqual(len(history["messages"]), 4)

        new_chat = self.client.post("/v1/completion", json={"content": self.payload["content"]})
        new_chat.raise_for_status()
        self.assertEqual(new_chat.json()["agent_id"], selected_id)
        self.assertEqual(new_chat.json()["model"], "custom-model")
        self.assertEqual([tool.name for tool in self.provider.stream.call_args.kwargs["tools"]], ["memory"])

    def test_new_chat_follows_profile_model_until_a_conversation_override(self):
        roster = self.client.get("/v1/agent-registry").json()
        agent_id = roster["default_agent_id"]
        profile_url = f"/v1/agents/{agent_id}"
        self.client.patch(profile_url, json={"provider": "local_test", "model": "initial"}).raise_for_status()
        content = {"content": [{"type": "text", "text": "Hello"}]}
        reply = self.client.post("/v1/completion", json=content).json()
        session_id = reply["session_id"]
        history_url = f"/v1/sessions/{session_id}"
        self.assertEqual(reply["model"], "initial")
        self.assertFalse(self.client.get(history_url).json()["model_override"])

        self.client.patch(profile_url, json={"model": "updated"}).raise_for_status()
        turn = {**content, "session_id": session_id}
        self.assertEqual(self.client.post("/v1/completion", json=turn).json()["model"], "updated")

        self.client.patch(history_url + "/model", json={"provider_id": "local_test", "model": "pinned"}).raise_for_status()
        self.client.patch(profile_url, json={"model": "later"}).raise_for_status()
        self.assertEqual(self.client.post("/v1/completion", json=turn).json()["model"], "pinned")
        self.assertTrue(self.client.get(history_url).json()["model_override"])

    def test_workspace_auth_and_local_callback_boundary(self):
        for path in ("/v1/sessions", "/v1/tools", "/v1/load_agents", "/v1/connections/google"):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path, headers={"Authorization": ""}).status_code, 401)
        self.assertEqual(self.client.get("/health", headers={"Authorization": ""}).status_code, 200)
        with TestClient(api.app, client=("192.0.2.10", 12345)) as remote:
            self.assertEqual(remote.get("/v1/connections/google/callback").status_code, 403)

    def test_rejects_oversize_json_before_processing(self):
        response = self.client.post("/v1/completion", content=b"{}",
            headers={"Content-Length": str(31 * 1024 * 1024), "Content-Type": "application/json"})
        self.assertEqual(response.status_code, 413)
        self.provider.stream.assert_not_called()

    def test_connection_changes_invalidate_provider_cache(self):
        api._PROVIDERS_CACHE["data"] = {"fixture": True}
        with patch.object(api.codex_auth.session, "disconnect", return_value=True):
            with TestClient(api.app, client=("127.0.0.1", 12345), headers=self.client.headers) as client:
                self.assertEqual(client.delete("/v1/connections/codex").status_code, 200)
        self.assertIsNone(api._PROVIDERS_CACHE["data"])
        api._PROVIDERS_CACHE["data"] = {"fixture": True}
        with patch.object(api.codex_auth.session, "finish_authorization", return_value=None):
            with TestClient(api.app, client=("127.0.0.1", 12345)) as client:
                self.assertEqual(client.get("/v1/connections/codex/callback?code=fixture&state=example", follow_redirects=False).status_code, 303)
        self.assertIsNone(api._PROVIDERS_CACHE["data"])

    def test_retries_across_stream_and_http_replay_the_same_turn(self):
        first = self.client.post("/v1/completion", json=self.payload).json()
        another = self.client.post("/v1/completion", json={**self.payload, "id": "other",
                                                           "session_id": first["session_id"]})
        self.assertEqual(another.status_code, 200)
        retry = self.client.post("/v1/completion/stream", json=self.payload)
        events = [json.loads(line[6:]) for line in retry.text.splitlines() if line.startswith("data: {")]
        self.assertEqual(events[0]["data"]["session_id"], first["session_id"])
        self.assertEqual(events[-2]["data"]["message"]["id"], first["id"])
        explicit = {**self.payload, "session_id": first["session_id"]}
        self.assertEqual(self.client.post("/v1/completion", json=explicit).json(), first)
        changed = {**explicit, "content": [{"type": "text", "text": "Changed"}]}
        self.assertEqual(self.client.post("/v1/completion/stream", json=changed).status_code, 409)
        self.assertEqual(self.provider.stream.call_count, 2)

    def test_interrupted_turn_is_sanitized_and_not_automatically_reexecuted(self):
        self.provider.stream.side_effect = RuntimeError("private diagnostic fixture")
        with self.assertLogs(level="ERROR"):
            failed = self.client.post("/v1/completion/stream", json=self.payload)
        self.assertIn("The provider could not complete", failed.text)
        self.assertNotIn("private diagnostic fixture", failed.text)
        self.assertEqual(self.client.post("/v1/completion", json=self.payload).status_code, 409)
        self.assertEqual(self.provider.stream.call_count, 1)

    def test_validation_does_not_echo_submitted_values(self):
        response = self.client.put("/v1/connections/google/setup", json={
            "client_id": "invalid", "client_secret": "sensitive-fixture-only", "models": []})
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("sensitive-fixture-only", response.text)
        self.assertTrue(all("input" not in e and "ctx" not in e for e in response.json()["detail"]))

    def test_catalog_pages_filters_and_reuses_cached_summaries(self):
        session_ids = []
        for index, title in enumerate(("Alpha", "Beta", "Gamma")):
            reply = self.client.post("/v1/completion", json={**self.payload, "id": f"page-{index}"}).json()
            session_ids.append(reply["session_id"])
            self.client.patch("/v1/sessions/" + reply["session_id"], json={"name": title}).raise_for_status()
        self.assertEqual(self.client.get("/v1/sessions?limit=1&sort=name").json()["total"], 3)
        with patch.object(api.session_catalog, "load_session", side_effect=AssertionError("unnecessary history read")):
            page = self.client.get("/v1/sessions?limit=1&offset=1&sort=name").json()
            self.assertEqual([item["name"] for item in page["sessions"]], ["Beta"])
            self.assertEqual(self.client.get("/v1/sessions?q=alp").json()["total"], 1)
            self.client.delete("/v1/sessions/" + session_ids[0]).raise_for_status()
            self.assertEqual(self.client.get("/v1/sessions").json()["total"], 2)

    def test_catalog_previews_keep_reply_time_after_rename_and_branch(self):
        with closing(sqlite3.connect(api.SESSION_DIRECTORY / ".catalog.sqlite3")) as db:
            db.execute("CREATE TABLE summary (id TEXT PRIMARY KEY, modified INTEGER, size INTEGER, "
                       "name TEXT, messages INTEGER, provider TEXT, model TEXT, agent TEXT)")
        bot = self.create_bot("Preview bot")
        primary = self.client.put(f"/v1/agents/{bot}/primary-session").json()["session_id"]
        separate = self.client.post(f"/v1/agents/{bot}/sessions").json()["session_id"]
        for session_id, text in [(primary, "Older\nreply"), (separate, "Newer reply")]:
            self.provider.stream.side_effect = lambda *args, **kwargs: iter([AIMessageChunk(content=text)])
            self.client.post("/v1/completion", json={"session_id": session_id, "text": "Hello"}).raise_for_status()

        def summaries():
            result = self.client.get("/v1/sessions", params={"agent_id": bot})
            result.raise_for_status()
            return {row["session_id"]: row for row in result.json()["sessions"]}

        before = summaries()
        self.assertEqual(before[primary]["last_reply"], "Older reply")
        self.assertEqual(before[separate]["last_reply"], "Newer reply")
        self.assertLess(before[primary]["last_reply_at"], before[separate]["last_reply_at"])
        primary_url = "/v1/sessions/" + primary
        primary_reply_id = self.client.get(primary_url).json()["messages"][-1]["id"]
        self.client.patch(primary_url, json={"name": "Renamed primary"}).raise_for_status()
        branch = self.client.post(primary_url + "/branch", json={"message_id": primary_reply_id})
        branch.raise_for_status()
        after = summaries()
        self.assertEqual(after[primary]["last_reply_at"], before[primary]["last_reply_at"])
        self.assertEqual(after[branch.json()["session_id"]]["last_reply_at"], before[primary]["last_reply_at"])

    def test_completion_capacity_is_held_and_released(self):
        from api.v1.access import TurnAdmission
        from unittest.mock import patch
        admission = TurnAdmission(per_minute=2, concurrent=1)
        with patch("api.v1.access.time.monotonic", return_value=100):
            self.assertTrue(admission.acquire())
            self.assertFalse(admission.acquire())
            admission.release()
            self.assertTrue(admission.acquire())
            admission.release()
            self.assertFalse(admission.acquire())
        with patch("api.v1.access.time.monotonic", return_value=161):
            self.assertTrue(admission.acquire())
            admission.release()

    def test_completion_returns_reply_and_persists_history(self):
        response = self.client.post("/v1/completion", json=self.payload)
        self.assertEqual(response.status_code, 200, response.text)
        reply = response.json()
        self.assertEqual(reply["content"], "Hello there")
        self.assertEqual(reply["reply_to"], "user-1")
        history = self.client.get(f"/v1/sessions/{reply['session_id']}").json()
        self.assertEqual([message["role"] for message in history["messages"]], ["user", "assistant"])
        self.assertEqual(history["messages"][-1]["id"], reply["id"])

    def test_stream_completes_and_matches_saved_message(self):
        response = self.client.post("/v1/completion/stream", json=self.payload)
        frames = [line.removeprefix("data: ") for line in response.text.splitlines() if line.startswith("data: ")]
        self.assertEqual(frames[-1], "[DONE]")
        events = [json.loads(frame) for frame in frames[:-1]]
        self.assertEqual([event["type"] for event in events], [
            "session", "message_start", "text_delta", "text_delta",
            "message_complete", "turn_complete",
        ])
        session_id = events[0]["data"]["session_id"]
        history = self.client.get(f"/v1/sessions/{session_id}").json()
        self.assertEqual(history["messages"][-1], events[-2]["data"]["message"])
        self.assertEqual(events[-1]["data"]["content"], "Hello there")

    def test_uses_saved_agent_and_preserves_identity_across_routes(self):
        agent = {
            "id": "researcher", "name": "Researcher", "provider": "local_test", "model": "agent-model",
            "identity": "Science editor", "behavior": "Verify claims", "system_prompt": "Cite sources",
            "reasoning_effort": "high", "tools": ["web_search_tool"],
        }
        self.agent_path.write_text(json.dumps({"agent": [agent]}), encoding="utf-8")
        content = {"content": [{"type": "text", "text": "Hi"}]}
        response = self.client.post("/v1/completion/stream", json={**content, "agent_id": "researcher"})
        self.assertEqual(response.status_code, 200, response.text)
        event = json.loads(response.text.splitlines()[0].removeprefix("data: "))
        details = event["data"]
        self.assertEqual(details["agent_id"], "researcher")
        self.assertEqual(details["model"], "agent-model")
        call = self.provider.stream.call_args
        system_prompt = call.args[0][0].content
        for text in ("Researcher", "Science editor", "Verify claims", "Cite sources"):
            self.assertIn(text, system_prompt)
        self.assertEqual(call.kwargs["reasoning_effort"], "high")
        self.assertEqual([tool.name for tool in call.kwargs["tools"]], ["web_search_tool"])

        session_id = details["session_id"]
        self.assertEqual(self.client.get(f"/v1/sessions/{session_id}").json()["agent_id"], "researcher")
        self.assertEqual(self.client.get("/v1/sessions").json()["sessions"][0]["agent_id"], "researcher")
        updates = {"name": "Updated researcher", "behavior": "Compare claims", "tools": []}
        updated = self.client.patch("/v1/agents/researcher", json=updates)
        self.assertEqual(updated.status_code, 200, updated.text)
        continued = self.client.post("/v1/completion", json={**content, "session_id": session_id})
        self.assertEqual(continued.status_code, 200, continued.text)
        self.assertEqual(continued.json()["agent_id"], "researcher")
        call = self.provider.stream.call_args
        self.assertIn("Compare claims", call.args[0][0].content)
        self.assertEqual(call.kwargs["tools"], [])

        mismatch = self.client.post("/v1/completion", json={
            **content, "session_id": session_id, "agent_id": "other",
        })
        self.assertEqual(mismatch.status_code, 409)
