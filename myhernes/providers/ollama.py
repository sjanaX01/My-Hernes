import os

import httpx
from langchain.chat_models import init_chat_model

from .base import ChatProvider, ModelInfo
from .registry import register



class OllamaProvider(ChatProvider):
    id = "ollama"
    name = "Ollama"
    base_url = "http://localhost:11434"
    env_key = "OLLAMA_BASE_URL"

    @classmethod
    def _endpoint(cls) -> str:
        return os.getenv(cls.env_key, cls.base_url).rstrip("/")

    @classmethod
    def is_configured(cls) -> bool:
        # Ollama is local and does not require an API key.
        return False

    @classmethod
    def to_status(cls):
        status = super().to_status()
        status.base_url = cls._endpoint()
        return status

    def __init__(self, model_name: str) -> None:
        super().__init__(model_name)
        endpoint = self._endpoint()
        api_base = endpoint if endpoint.endswith("/v1") else f"{endpoint}/v1"
        self._model = init_chat_model(
            model=model_name,
            model_provider="openai",
            base_url=api_base,
            api_key="ollama",
        )

    @classmethod
    def get_available_models(cls) -> list[ModelInfo]:
        endpoint = cls._endpoint()
        response = httpx.get(f"{endpoint}/api/tags", timeout=5.0)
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
