from unittest import TestCase
from unittest.mock import patch, Mock
from urllib.parse import parse_qs, urlsplit

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.v1 import google_auth as routes
from myhernes.providers.auth.google_cloud import VertexProvider


class ConnectionTests(TestCase):
    def setUp(self):
        self.records = {}
        def save(name, data):
            self.records[name] = data.copy()

        store = lambda name: self.records.get(name, {}).copy()
        for module in [routes, "myhernes.providers.auth.google_cloud", "myhernes.providers.anthropic"]:
            if module is routes:
                self.enterContext(patch.object(routes, "write_record", side_effect=save))
                self.enterContext(patch.object(routes, "read_record", side_effect=store))
            else:
                self.enterContext(patch(module + ".read_record", side_effect=store))
        self.enterContext(patch.dict(routes.pending, clear=True))
        app = FastAPI()
        app.include_router(routes.router)
        self.client = TestClient(app, client=("127.0.0.1", 12121))
        self.config = dict(client_id="test.apps.googleusercontent.com", client_secret="example",
                           project="example-project", location="global", models=["gemini-test"])

    def test_google_connect_refresh_credentials_and_disconnect(self):
        path = "/v1/connections/google"
        self.assertEqual(self.client.post(path + "/start").status_code, 409)
        self.assertEqual(self.client.put(path + "/setup", json=self.config).json(), {"configured": False, "ready": True})
        url = urlsplit(self.client.post(path + "/start").json()["url"])
        params = parse_qs(url.query)
        self.assertEqual(url.hostname, "accounts.google.com")
        self.assertEqual(params["code_challenge_method"], ["S256"])
        state = params["state"][0]
        exchange = Mock()
        exchange.json.return_value = dict(refresh_token="synthetic-refresh", scope=routes.SCOPE)
        callback = path + "/callback"
        with patch.object(httpx, "post", return_value=exchange) as post:
            result = self.client.get(callback, params=dict(state=state, code="example"), follow_redirects=False)
            self.assertEqual(result.status_code, 303)
            self.assertIn("code_verifier", post.call_args.kwargs["data"])
            self.assertEqual(self.client.get(callback, params=dict(state=state, code="example")).status_code, 400)
        self.assertEqual([m.id for m in VertexProvider.get_available_models()], ["gemini-test"])
        with patch("myhernes.providers.auth.google_cloud.ChatGoogleGenerativeAI") as chat:
            VertexProvider("gemini-test").get_model()
            self.assertTrue(chat.call_args.kwargs["vertexai"])
            self.assertEqual(chat.call_args.kwargs["project"], "example-project")
        with patch.object(httpx, "post", return_value=Mock(is_success=True)):
            self.assertTrue(self.client.delete(path).json()["revoked"])
        self.assertFalse(VertexProvider.is_configured())

    def test_claude_only_saves_a_verified_key(self):
        path = "/v1/connections/anthropic"
        payload = {"key": "fixture-api-key"}
        with patch.object(httpx, "get", return_value=Mock(status_code=401)):
            self.assertEqual(self.client.put(path, json=payload).status_code, 422)
            self.assertNotIn("anthropic", self.records)
        with patch.object(httpx, "get", return_value=Mock(status_code=200, is_success=True)):
            response = self.client.put(path, json=payload)
            self.assertEqual(response.json(), {"configured": True})
        self.assertTrue(self.client.get(path).json()["stored"])
        self.assertFalse(self.client.delete(path).json()["stored"])
