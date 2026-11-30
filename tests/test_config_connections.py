import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

import main
from api.v1 import provider_connections
from api.v1.access import workspace_token
from myhernes.config import config
from myhernes.providers.auth import credential_store
from myhernes.providers.openrouter import OpenRouterProvider
from myhernes.providers.registry import provider_registry


class ConfigConnectionTests(TestCase):
    def setUp(self):
        temporary = self.enterContext(TemporaryDirectory())
        self.root = Path(temporary)
        self.enterContext(patch.object(config, "directory", self.root / "user"))
        self.legacy = self.root / "connections"
        self.legacy.mkdir()
        self.enterContext(patch.object(credential_store, "_legacy_directory", return_value=self.legacy))
        app = FastAPI()
        app.include_router(provider_connections.router)
        self.client = self.enterContext(TestClient(app, client=("127.0.0.1", 5000)))

    def test_legacy_agent_profiles_and_credentials_share_one_config(self):
        profile = {"id": "old-agent", "name": "Existing agent"}
        (self.root / "agent.json").write_text(json.dumps({"agent": [profile]}), encoding="utf-8")
        (self.legacy / "codex.bin").write_text('{"active": "example"}', encoding="utf-8")
        with patch.object(main, "ROOT_DIR", self.root), patch.object(main, "AGENT_PATH", None):
            registry = main.read_agent_registry()
            main.set_default_agent(profile["id"])
            self.assertEqual(main.read_agent_profile(profile["id"]), profile)
        self.assertEqual(credential_store.read_record("codex"), {"active": "example"})
        config.config_file.with_name("api-token").write_text("a" * 40, encoding="ascii")
        with patch.dict(os.environ):
            os.environ.pop("MYHERNES_API_TOKEN", None)
            self.assertEqual(workspace_token(), "a" * 40)
        saved = json.loads(config.config_file.read_text(encoding="utf-8"))
        self.assertEqual(saved["agents"]["default_agent_id"], profile["id"])
        self.assertEqual(saved["agents"]["built_in_agent_id"], registry["built_in_agent_id"])
        self.assertIn("settings", saved["main_agent"])
        self.assertEqual(saved["connections"]["codex"]["active"], "example")
        self.assertEqual(saved["workspace_token"], "a" * 40)
        credential_store.write_record("codex", {})
        self.assertEqual(credential_store.read_record("codex"), {})

    def test_simultaneous_provider_writes_keep_each_record(self):
        providers = ("openai", "mistral", "groq", "openrouter")
        with ThreadPoolExecutor(max_workers=len(providers)) as pool:
            list(pool.map(lambda provider: credential_store.write_record(provider, {"key": provider}), providers))
        self.assertEqual(set(config.get("connections")), set(providers))

    def test_rejected_key_preserves_existing_key_and_success_is_redacted(self):
        path = "/v1/connections/openrouter"
        request = httpx.Request("GET", "https://openrouter.ai/api/v1/key")
        credential_store.write_record("openrouter", {"key": "original-fixture"})
        with patch.object(httpx, "get", return_value=httpx.Response(401, request=request)):
            rejected = self.client.put(path, json={"key": "rejected-fixture"})
        self.assertEqual(rejected.status_code, 422)
        self.assertNotIn("rejected-fixture", rejected.text)
        self.assertEqual(OpenRouterProvider.get_api_key(), "original-fixture")
        with patch.object(httpx, "get", return_value=httpx.Response(200, request=request)) as get:
            saved = self.client.put(path, json={"key": "replacement-fixture"})
            tested = self.client.post(path + "/test")
        self.assertEqual(saved.json(), {"configured": True})
        self.assertEqual(tested.json(), {"connected": True})
        self.assertEqual(get.call_args.args[0], str(request.url))
        self.assertEqual(get.call_args.kwargs["headers"], {"Authorization": "Bearer replacement-fixture"})
        self.assertNotIn("replacement-fixture", self.client.get("/v1/connections").text)
        self.assertEqual(OpenRouterProvider.get_api_key(), "replacement-fixture")

    def test_ollama_connection_requires_a_valid_model_catalog(self):
        path = "/v1/connections/ollama"
        request = httpx.Request("GET", "http://localhost:11434/api/tags")
        with patch.object(httpx, "get", return_value=httpx.Response(200, request=request, json={})):
            self.assertEqual(self.client.put(path, json={}).status_code, 422)
        with patch.object(httpx, "get", return_value=httpx.Response(200, request=request, json={"models": []})):
            self.assertEqual(self.client.put(path, json={}).status_code, 200)
        self.assertTrue(provider_registry.get_class("ollama").is_configured())
