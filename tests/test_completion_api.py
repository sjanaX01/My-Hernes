import json
from pathlib import Path
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, AIMessageChunk

from api.v1 import api
from config import Settings
import main
from myhernes.providers.base import ChatProvider


class CompletionApiTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.agent_path = Path(temp.name) / "agents" / "agent.json"
        self.agent_path.parent.mkdir()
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
        key_patch = patch.dict("os.environ", {"MYHERNES_API_TOKEN": "unit-test-token-that-never-leaves-tests"})
        key_patch.start()
        self.addCleanup(key_patch.stop)
        self.client = TestClient(api.app, headers={"Authorization": "Bearer unit-test-token-that-never-leaves-tests"}, raise_server_exceptions=False)
        self.addCleanup(self.client.close)
        self.payload = {
            "id": "user-1", "provider_id": "local_test", "model_id": "test-model",
            "content": [{"type": "text", "text": "Hi"}],
        }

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
