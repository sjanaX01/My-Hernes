import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from api.v1 import api
import main
from myhernes.providers.base import ChatProvider


class LocalProvider(ChatProvider):
    id = "local_test"
    name = "Test provider"
    models = []

    @classmethod
    def is_configured(cls):
        return True

    def get_model(self):
        raise AssertionError("Creating an agent must not call a model")


class CreateAgentApiTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "agent.json"
        patches = [
            patch.object(main, "AGENT_PATH", self.path),
            patch("main.get_provider", side_effect=lambda provider, model: LocalProvider(model)),
            patch.object(api.provider_registry, "get_class", return_value=LocalProvider),
        ]
        for item in patches:
            item.start()
            self.addCleanup(item.stop)
        key_patch = patch.dict("os.environ", {"MYHERNES_API_TOKEN": "unit-test-token-that-never-leaves-tests"})
        key_patch.start()
        self.addCleanup(key_patch.stop)
        self.client = TestClient(api.app, headers={"Authorization": "Bearer unit-test-token-that-never-leaves-tests"})
        self.addCleanup(self.client.close)

    def test_creates_and_persists_request_fields_and_returns_json(self):
        payload = {
            "name": "Researcher", "title": "Research assistant",
            "description": "Finds reliable sources", "provider": "local_test",
            "model": "model-a", "tools": ["web_search_tool"],
            "system_prompt": "Find and cite sources.", "reasoning_effort": "high",
        }
        response = self.client.post("/v1/create_agent", json=payload)
        self.assertEqual(response.status_code, 201, response.text)
        result = response.json()
        self.assertTrue(result["id"])
        for field, value in payload.items():
            self.assertEqual(result[field], value)
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8")), {"agent": [result]})

    def test_minimal_requests_get_distinct_ids_and_append(self):
        first = self.client.post("/v1/create_agent", json={"name": "First", "tools": []})
        second = self.client.post("/v1/create_agent", json={"name": "Second", "tools": []})
        self.assertEqual(first.status_code, 201, first.text)
        self.assertEqual(second.status_code, 201, second.text)
        self.assertNotEqual(first.json()["id"], second.json()["id"])
        saved = json.loads(self.path.read_text(encoding="utf-8"))["agent"]
        self.assertEqual([item["name"] for item in saved], ["First", "Second"])
        self.assertEqual(saved[0]["tools"], [])

    def test_load_agents_returns_created_agents(self):
        empty = self.client.get("/v1/load_agents")
        self.assertEqual(empty.status_code, 200)
        self.assertEqual(empty.json(), [])
        first = self.client.post("/v1/create_agent", json={"name": "First", "tools": []})
        second = self.client.post("/v1/create_agent", json={"name": "Second", "tools": ["web_search_tool"]})
        loaded = self.client.get("/v1/load_agents")
        self.assertEqual(loaded.status_code, 200, loaded.text)
        self.assertEqual(loaded.json(), [first.json(), second.json()])

    def test_profile_updates_preserve_other_fields_and_can_clear_avatar(self):
        avatar = {
            "color": "#aabbcc", "symbol": "R",
            "image": "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        }
        created = self.client.post("/v1/create_agent", json={
            "name": "Research", "identity": "A researcher", "behavior": "Work carefully",
            "system_prompt": "Cite all claims", "avatar": avatar, "tools": [],
        })
        self.assertEqual(created.status_code, 201, created.text)
        self.assertEqual(created.json()["avatar"], avatar)
        agent_id = created.json()["id"]
        with patch.object(LocalProvider, "is_configured", return_value=False):
            updated = self.client.patch(f"/v1/agents/{agent_id}", json={"name": "Analyst", "avatar": None})
            self.assertEqual(updated.status_code, 200, updated.text)
            self.assertEqual(updated.json(), {**created.json(), "name": "Analyst", "avatar": None})
            self.assertEqual(self.client.get("/v1/load_agents").json(), [updated.json()])
        self.assertEqual(self.client.patch("/v1/agents/missing", json={"name": "Other"}).status_code, 404)

    def test_rejects_duplicate_ids_and_avatar_type_mismatches(self):
        original = self.client.post("/v1/create_agent", json={"id": "example", "name": "First"})
        self.assertEqual(original.status_code, 201)
        duplicate = self.client.post("/v1/create_agent", json={"id": "example", "name": "Second"})
        self.assertEqual(duplicate.status_code, 409)
        invalid = self.client.patch("/v1/agents/example", json={
            "avatar": {"color": "#aabbcc", "symbol": "X", "image": "data:image/png;base64,PGh0bWw+"}
        })
        self.assertEqual(invalid.status_code, 422)
        self.assertEqual(self.client.get("/v1/load_agents").json(), [original.json()])
        tools = self.client.get("/v1/tools").json()["tools"]
        self.assertIn("web_search_tool", {tool["name"] for tool in tools})

    def test_load_agents_reports_invalid_storage(self):
        self.path.write_text("{broken", encoding="utf-8")
        with self.assertLogs("api.v1.api", level="ERROR"):
            response = self.client.get("/v1/load_agents")
        self.assertEqual(response.status_code, 500)
        self.assertEqual(self.path.read_text(encoding="utf-8"), "{broken")

    def test_invalid_payloads_do_not_write(self):
        for payload in ({}, {"name": "   "}, {"name": "Valid", "path": "other.json"},
                        {"name": "Valid", "tools": "web_fetch"},
                        {"name": "Valid", "reasoning_effort": "invalid"}):
            with self.subTest(payload=payload):
                response = self.client.post("/v1/create_agent", json=payload)
                self.assertEqual(response.status_code, 422, response.text)
                self.assertFalse(self.path.exists())

    def test_unknown_tools_do_not_write(self):
        response = self.client.post("/v1/create_agent", json={"name": "Test", "tools": ["missing"]})
        self.assertEqual(response.status_code, 422, response.text)
        self.assertFalse(self.path.exists())

    def test_unknown_provider_does_not_write(self):
        with patch.object(api.provider_registry, "get_class", side_effect=ValueError("Unknown provider")):
            response = self.client.post("/v1/create_agent", json={"name": "Test", "provider": "missing"})
        self.assertEqual(response.status_code, 404, response.text)
        self.assertFalse(self.path.exists())

    def test_unconfigured_provider_does_not_write(self):
        with patch.object(LocalProvider, "is_configured", return_value=False):
            response = self.client.post("/v1/create_agent", json={"name": "Test"})
        self.assertEqual(response.status_code, 409, response.text)
        self.assertFalse(self.path.exists())

    def test_invalid_storage_returns_500_and_preserves_file(self):
        self.path.write_text("{broken", encoding="utf-8")
        with self.assertLogs("api.v1.api", level="ERROR"):
            response = self.client.post("/v1/create_agent", json={"name": "Test"})
        self.assertEqual(response.status_code, 500, response.text)
        self.assertEqual(self.path.read_text(encoding="utf-8"), "{broken")


if __name__ == "__main__":
    unittest.main()
