import json
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage, AIMessageChunk

from api.v1 import api
from config import Settings
from myhernes.providers.base import ChatProvider


class CompletionApiTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        provider = Mock(spec=ChatProvider)
        provider.invoke.return_value = AIMessage(content="A greeting")
        provider.stream.side_effect = lambda *args, **kwargs: iter([
            AIMessageChunk(content="Hello "), AIMessageChunk(content="there"),
        ])
        spec = Mock(models=[])
        spec.is_configured.return_value = True
        for item in [
            patch.object(Settings, "sessions_dir", temp.name),
            patch.object(api.provider_registry, "get_class", return_value=spec),
            patch.object(api.provider_registry, "get", return_value=provider),
        ]:
            item.start()
            self.addCleanup(item.stop)
        self.client = TestClient(api.app, raise_server_exceptions=False)
        self.addCleanup(self.client.close)
        self.payload = {
            "id": "user-1", "provider_id": "local_test", "model_id": "test-model",
            "content": [{"type": "text", "text": "Hi"}],
        }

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
