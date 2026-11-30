from langchain.chat_models import init_chat_model
from langchain_core.language_models.chat_models import BaseChatModel
from typing import List
from .base import ChatProvider, ModelInfo
from .registry import register
import httpx

@register
class GeminiProvider(ChatProvider):
    id = "google_genai"
    name = "Google Gemini"
    base_url = "https://generativelanguage.googleapis.com/v1beta"
    env_key = "GOOGLE_API_KEY"

    @classmethod
    def _connection_request(cls, key, endpoint):
        return httpx.get(f"{cls.base_url}/models", headers={"x-goog-api-key": key},
                         params={"pageSize": 1}, timeout=12)

    def __init__(self, model_id: str) -> None:
        super().__init__(model_id)
        self._model = init_chat_model(
            model=model_id,
            model_provider="google_genai",
            api_key=self.get_api_key(),
            include_thoughts=True,
        )

    @classmethod
    def get_available_models(cls) -> list[ModelInfo]:
        api_key = cls.get_api_key()
        if not api_key:
            return []
        response = httpx.get(
            f"{cls.base_url}/models",
            headers={"x-goog-api-key": api_key},
            params={"pageSize": 1000},
            timeout=10.0,
        )
        response.raise_for_status()
        models = []
        for item in response.json().get("models", []):
            model_id = item.get("name", "").removeprefix("models/")
            methods = item.get("supportedGenerationMethods", [])
            if model_id and (not methods or "generateContent" in methods):
                models.append(ModelInfo(
                    id=model_id,
                    name=item.get("displayName") or model_id,
                    context_window=item.get("inputTokenLimit"),
                ))
        return models


    def get_model(self) -> BaseChatModel:
        return self._model
