"""Google Cloud user authorization for a local Vertex AI workspace."""
from threading import RLock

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

    @classmethod
    def is_configured(cls) -> bool:
        return bool(settings().get("refresh_token"))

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
