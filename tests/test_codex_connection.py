import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx
import httpx2
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI
from fastapi.testclient import TestClient
from langchain_core.messages import HumanMessage
from langchain_core.tools import tool

from api.v1.codex_auth import router
from myhernes.providers.auth import codex_session as auth
from myhernes.providers.auth import credential_store
from myhernes.providers.codex import CodexProvider


class CodexAccountTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)/"credentials"
        self.enterContext(patch.object(credential_store.config, "directory", root))
        self.enterContext(patch.object(credential_store, "_legacy_directory", return_value=root / "legacy"))
        self.enterContext(patch.object(auth, "_attempts", {}))
        app = FastAPI()
        app.include_router(router)
        self.client = self.enterContext(TestClient(app, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 5000)))
        self.path = "/v1/connections/codex"
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.enterContext(patch.object(auth.KEYS, "get_signing_key_from_jwt", return_value=SimpleNamespace(key=self.key.public_key())))

    def start(self):
        result = self.client.post(self.path + "/start")
        self.assertEqual(result.status_code, 200, result.text)
        url = urlsplit(result.json()["url"])
        self.assertEqual(url.hostname, "auth.openai.com")
        return {key: value[0] for key, value in parse_qs(url.query).items()}

    def token(self, nonce):
        identity = jwt.encode({"iss": auth.ISSUER, "aud": "oaiapp_mytest", "iat": int(time.time()),
                               "exp": int(time.time()) + 3600, "nonce": nonce, "sub": "user123"},
                              self.key, algorithm="RS256")
        return {"scope": auth.SCOPES, "token_type": "Bearer", "expires_in": 3600, "access_token": "test-token",
                "refresh_token": "test-refresh", "id_token": identity}

    def finish(self, params, token):
        query = {"state": params["state"], "code": "test-code", "client_id": "oaiapp_mytest"}
        with patch.object(auth, "_token_request", return_value=token) as exchange:
            response = self.client.get(self.path + "/callback", params=query, follow_redirects=False)
        return response, exchange

    def test_local_registration_persists_refreshes_and_disconnects(self):
        params = self.start()
        self.assertEqual(params["client_id"], auth.DYNAMIC)
        self.assertEqual(params["redirect_uri"], "http://127.0.0.1:8000" + self.path + "/callback")
        response, exchange = self.finish(params, self.token(params["nonce"]))
        self.assertEqual(response.status_code, 303)
        self.assertEqual(response.headers["Location"], "http://localhost:3000/models")
        self.assertEqual(exchange.call_args.args[0]["client_id"], "oaiapp_mytest")
        self.assertEqual(exchange.call_args.args[0]["redirect_uri"], params["redirect_uri"])
        self.assertNotIn("test-token", self.client.get(self.path).text)
        self.assertEqual(auth.access_token(), "test-token")
        if os.name == "nt":
            import win32security
            info = win32security.GetNamedSecurityInfo(str(credential_store.config.config_file),
                win32security.SE_FILE_OBJECT, win32security.DACL_SECURITY_INFORMATION | win32security.OWNER_SECURITY_INFORMATION)
            acl = info.GetSecurityDescriptorDacl()
            self.assertEqual(acl.GetAceCount(), 1)
            self.assertEqual(acl.GetAce(0)[2], info.GetSecurityDescriptorOwner())
        record = credential_store.read_record("codex")
        record["accounts"]["oaiapp_mytest"]["expires_at"] = time.time()
        credential_store.write_record("codex", record)
        renewed = dict(self.token(params["nonce"]), refresh_token="new-refresh", access_token="new-access")
        with patch.object(auth, "_token_request", return_value=renewed) as refresh:
            self.assertEqual(auth.access_token(), "new-access")
            self.assertEqual(refresh.call_args.args[0]["refresh_token"], "test-refresh")
        with patch.object(httpx, "post", return_value=httpx.Response(200)) as revoke:
            self.assertEqual(self.client.delete(self.path).json(), {"configured": False, "revoked": True})
            self.assertEqual(revoke.call_args.kwargs["data"]["token"], "new-refresh")
        again = self.start()
        self.assertEqual(again["client_id"], "oaiapp_mytest")
        self.assertEqual(again["ext_agent_host_id"], params["ext_agent_host_id"])
        self.assertNotIn("agent_name_hint", again)

    def test_invalid_nonce_scope_and_replayed_state_keep_account_disconnected(self):
        for issue in ("nonce", "scope", "signature"):
            params = self.start()
            token = self.token("wrong" if issue == "nonce" else params["nonce"])
            if issue == "scope":
                token["scope"] = "openid"
            if issue == "signature":
                token["id_token"] = "invalid"
            reply, exchange = self.finish(params, token)
            self.assertEqual(reply.status_code, 400)
            exchange.assert_called_once()
            _, exchange = self.finish(params, token)
            exchange.assert_not_called()
            self.assertFalse(self.client.get(self.path).json()["configured"])

    def test_disconnect_while_exchanging_cannot_restore_credentials(self):
        params = self.start()
        def exchange(_):
            auth.disconnect()
            return self.token(params["nonce"])
        with patch.object(auth, "_token_request", side_effect=exchange):
            result = self.client.get(self.path + "/callback", params={
                "state": params["state"], "code": "test-code", "client_id": "oaiapp_mytest",
            })
        self.assertEqual(result.status_code, 400)
        self.assertFalse(auth.connection_status()["configured"])

    def test_non_local_connection_rejected(self):
        app = FastAPI()
        app.include_router(router)
        with TestClient(app, client=("203.0.113.4", 5001)) as remote:
            self.assertEqual(remote.post(self.path + "/start").status_code, 403)


class CodexInferenceTests(unittest.TestCase):
    @staticmethod
    def _events(terminal):
        events = [{"type": "response.output_text.delta", "item_id": "msg_1", "output_index": 0,
                   "content_index": 0, "sequence_number": 1, "delta": "Hello"}]
        if terminal:
            events.append({"type": "response." + terminal, "sequence_number": 2, "response": {
                "object": "response", "id": "resp_1", "model": "test-model", "created_at": 1,
                "output": [], "status": terminal}})
        return "".join("event: " + e["type"] + "\ndata: " + json.dumps(e) + "\n\n" for e in events)

    def test_models_follow_account_visibility_and_order(self):
        models = {"models": [
            {"slug": "z", "visibility": "list", "display_name": "Z"},
            {"slug": "a", "visibility": "hidden", "display_name": "A"},
            {"slug": "b", "visibility": "list", "display_name": "B"},
        ]}
        result = httpx.Response(200, json=models, request=httpx.Request("GET", auth.RESOURCE + "/models"))
        with (patch.object(CodexProvider, "is_configured", return_value=True),
              patch.object(auth, "access_token", return_value="fixture"),
              patch.object(httpx, "get", return_value=result) as request):
            self.assertEqual([m.id for m in CodexProvider.get_available_models()], ["z", "b"])
            self.assertEqual(request.call_args.kwargs["headers"], {"Authorization": "Bearer fixture"})

    def test_streaming_payload_and_terminal_event(self):
        @tool
        def sample() -> str:
            """Return a test fixture."""
            return "fixture"

        request_payloads = []
        def send(client, request, **kwargs):
            self.assertEqual(str(request.url), "https://api.openai.com/v1/responses")
            self.assertEqual(request.headers["Authorization"], "Bearer test-token")
            request_payloads.append(json.loads(request.content))
            return httpx2.Response(200, text=self._events("completed"), request=request,
                                  headers={"Content-Type": "text/event-stream"})

        with patch.object(auth, "access_token", return_value="test-token"), patch.object(httpx2.Client, "send", send):
            result = CodexProvider("test-model").invoke([HumanMessage("Hi")], [sample], "medium")
        self.assertEqual(result.text, "Hello")
        self.assertIs(request_payloads[0]["store"], False)
        self.assertIs(request_payloads[0]["stream"], True)
        self.assertNotIn("previous_response_id", request_payloads[0])
        self.assertEqual(request_payloads[0]["tools"][0]["name"], "sample")

    def test_incomplete_or_interrupted_response_fails(self):
        for terminal in (None, "incomplete"):
            def send(client, request, **kwargs):
                return httpx2.Response(200, text=self._events(terminal), request=request,
                                      headers={"Content-Type": "text/event-stream"})
            with (patch.object(auth, "access_token", return_value="test-token"),
                  patch.object(httpx2.Client, "send", send), self.assertRaises(auth.ConnectionFailure)):
                CodexProvider("test-model").invoke([HumanMessage("Hi")])
