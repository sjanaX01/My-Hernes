import httpx
from langchain.chat_models import init_chat_model

from .base import ChatProvider, ModelInfo
from .model_catalog import fetch_openai_compatible_models
from .registry import register
from langchain_core.language_models.chat_models import BaseChatModel


@register
class CohereProvider(ChatProvider):
    id = "cohere"
    name = "Cohere"
    base_url = "https://api.cohere.ai/compatibility/v1"
    env_key = "COHERE_API_KEY"

    @classmethod
    def _connection_request(cls, key, endpoint):
        return httpx.get("https://api.cohere.com/v1/models?endpoint=chat",
                         headers={"Authorization": f"Bearer {key}"}, timeout=12)

    def __init__(self, model_name: str) -> None:
        super().__init__(model_name)
        self._model = init_chat_model(
            model=model_name,
            model_provider="openai",
            base_url=self.base_url,
            api_key=self.get_api_key(),
        )

    @classmethod
    def get_available_models(cls) -> list[ModelInfo]:
        return fetch_openai_compatible_models(
            "https://api.cohere.com/v1",
            cls.get_api_key(),
            endpoint="/models?endpoint=chat",
            default_context_window=128000,
        )
    def get_model(self) -> BaseChatModel:
        return self._model
