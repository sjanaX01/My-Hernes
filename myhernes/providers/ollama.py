import os

import httpx
from langchain.chat_models import init_chat_model

from .base import ChatProvider, ModelInfo
from .auth.credential_store import read_record
from .registry import register



@register
class OllamaProvider(ChatProvider):
    id = "ollama"
    name = "Ollama"
    base_url = "http://localhost:11434"
    env_key = "OLLAMA_BASE_URL"
    connection_kind = "local"

    @classmethod
    def connection_endpoint(cls) -> str:
        record = read_record(cls.id)
        return (record.get("endpoint") or os.getenv(cls.env_key) or cls.base_url).rstrip("/").removesuffix("/v1")

    @classmethod
    def is_configured(cls) -> bool:
        # Ollama is local and does not require an API key.
        record = read_record(cls.id)
        return bool(record.get("endpoint") or os.getenv(cls.env_key))

    @classmethod
    def to_status(cls):
        status = super().to_status()
        status.base_url = cls.connection_endpoint()
        return status

    @classmethod
    def _connection_request(cls, key, endpoint):
        response = httpx.get(f"{endpoint or cls.connection_endpoint()}/api/tags", timeout=5)
        if response.is_success:
            data = response.json()
            if not isinstance(data, dict) or not isinstance(data.get("models"), list):
                raise ValueError("The server did not return an Ollama model list.")
        return response

    def __init__(self, model_name: str) -> None:
        super().__init__(model_name)
        self._model = init_chat_model(
            model=model_name,
            model_provider="openai",
            base_url=f"{self.connection_endpoint()}/v1",
            api_key="ollama",
        )

    @classmethod
    def get_available_models(cls) -> list[ModelInfo]:
        response = cls._connection_request(None, None)
        response.raise_for_status()
        return [
            ModelInfo(
                id=item["name"],
                name=item.get("details", {}).get("family") or item["name"],
                # Ollama's /api/tags does not report per-model context; the
                # window is a server-side num_ctx setting, so leave it unknown.
            )
            for item in response.json().get("models", [])
            if item.get("name")
        ]

    def get_model(self):
        return self._model
