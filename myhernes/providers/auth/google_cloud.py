"""Google Cloud user authorization for a local Vertex AI workspace."""
from threading import RLock

import httpx
from google.oauth2.credentials import Credentials
from langchain_google_genai import ChatGoogleGenerativeAI

from ..base import ChatProvider, ModelInfo
from .credential_store import read_record
from ..registry import register

SCOPE = "https://www.googleapis.com/auth/cloud-platform"
TOKEN_URL = "https://oauth2.googleapis.com/token"
lock = RLock()


def settings() -> dict:
    return read_record("google")


@register
class VertexProvider(ChatProvider):
    id = "google_vertex"
    name = "Google Cloud · Vertex AI"
    env_key = "MYHERNES_GOOGLE_CLIENT_ID"
    base_url = "https://aiplatform.googleapis.com"
    connection_kind = "oauth"

    @classmethod
    def is_configured(cls) -> bool:
        return bool(settings().get("refresh_token"))

    @classmethod
    def _connection_request(cls, key, endpoint):
        data = settings()
        if not data.get("refresh_token"):
            raise ValueError("Connect Google Cloud first.")
        response = httpx.post(TOKEN_URL, data={
            "grant_type": "refresh_token", "refresh_token": data["refresh_token"],
            "client_id": data["client_id"], "client_secret": data["client_secret"],
        }, timeout=12)
        response.raise_for_status()
        token = response.json()["access_token"]
        project, location, model = data["project"], data["location"], data["models"][0]
        host = "aiplatform.googleapis.com" if location == "global" else f"{location}-aiplatform.googleapis.com"
        return httpx.post(
            f"https://{host}/v1/projects/{project}/locations/{location}/publishers/google/models/{model}:countTokens",
            headers={"Authorization": f"Bearer {token}", "x-goog-user-project": project},
            json={"contents": [{"role": "user", "parts": [{"text": "Connection test"}]}]},
            timeout=12,
        )

    @classmethod
    def get_available_models(cls) -> list[ModelInfo]:
        data = settings()
        return [ModelInfo(id=model, name=model) for model in data.get("models", [])] if data.get("refresh_token") else []

    def get_model(self):
        data = settings()
        if not data.get("refresh_token"):
            raise ValueError("Reconnect Google Cloud in Models & providers.")
        credentials = Credentials(
            token=None, refresh_token=data["refresh_token"], token_uri=TOKEN_URL,
            client_id=data["client_id"], client_secret=data["client_secret"],
            scopes=[SCOPE], quota_project_id=data["project"],
        )
        return ChatGoogleGenerativeAI(model=self.model_id, vertexai=True, credentials=credentials,
                                      project=data["project"], location=data["location"])
