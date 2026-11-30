from unittest import TestCase
from unittest.mock import patch, Mock
from urllib.parse import parse_qs, urlsplit

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.v1 import google_auth as routes, provider_connections
from myhernes.providers.auth.google_cloud import VertexProvider


class ConnectionTests(TestCase):
    def setUp(self):
        self.records = {}
        def save(name, data):
            self.records[name] = data.copy()

        store = lambda name: self.records.get(name, {}).copy()
        for module in [routes, provider_connections]:
            self.enterContext(patch.object(module, "write_record", side_effect=save))
            self.enterContext(patch.object(module, "read_record", side_effect=store))
        for module in ["myhernes.providers.auth.google_cloud", "myhernes.providers.base"]:
            self.enterContext(patch(module + ".read_record", side_effect=store))
        self.enterContext(patch.dict(routes.pending, clear=True))
        app = FastAPI()
        app.include_router(routes.router)
        app.include_router(provider_connections.router)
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
        probe = httpx.Request("POST", "https://aiplatform.googleapis.com")
        with patch.object(httpx, "post", side_effect=[
            httpx.Response(200, request=probe, json={"access_token": "fixture-access"}),
            httpx.Response(200, request=probe, json={"totalTokens": 3}),
        ]) as post:
            self.assertEqual(self.client.post("/v1/connections/google_vertex/test").json(), {"connected": True})
            self.assertEqual(post.call_args_list[0].kwargs["data"]["refresh_token"], "synthetic-refresh")
            self.assertIn("/locations/global/publishers/google/models/gemini-test:countTokens", post.call_args.args[0])
        with patch.object(httpx, "post", return_value=Mock(is_success=True)):
            self.assertTrue(self.client.delete(path).json()["revoked"])
        self.assertFalse(VertexProvider.is_configured())

    def test_claude_only_saves_a_verified_key(self):
        path = "/v1/connections/anthropic"
        payload = {"key": "fixture-api-key"}
        request = httpx.Request("GET", "https://api.anthropic.com/v1/models")
        with patch.object(httpx, "get", return_value=httpx.Response(401, request=request)):
            self.assertEqual(self.client.put(path, json=payload).status_code, 422)
            self.assertNotIn("anthropic", self.records)
        with patch.object(httpx, "get", return_value=httpx.Response(200, request=request)):
            response = self.client.put(path, json=payload)
            self.assertEqual(response.json(), {"configured": True})
        self.assertTrue(self.client.get(path).json()["stored"])
        self.assertFalse(self.client.delete(path).json()["stored"])
