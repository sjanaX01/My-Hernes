import os

import httpx
from langchain.chat_models import init_chat_model

from .base import ChatProvider, ModelInfo
from .registry import register
from langchain_core.language_models.chat_models import BaseChatModel


@register
class AzureOpenAIProvider(ChatProvider):
    id = "azure_openai"
    name = "Azure OpenAI"
    env_key = "AZURE_OPENAI_API_KEY"

    @classmethod
    def _endpoint(cls) -> str | None:
        return os.getenv("AZURE_OPENAI_ENDPOINT", "").rstrip("/") or None

    @classmethod
    def is_configured(cls) -> bool:
        return bool(cls.get_api_key() and cls._endpoint())

    @classmethod
    def to_status(cls):
        status = super().to_status()
        status.base_url = cls._endpoint()
        return status

    def __init__(self, model_name: str) -> None:
        super().__init__(model_name)
        endpoint = self._endpoint()
        if not endpoint:
            raise ValueError("AZURE_OPENAI_ENDPOINT must be set for Azure OpenAI")
        self._model = init_chat_model(
            model=model_name,
            model_provider="azure_openai",
            api_key=self.get_api_key(),
            azure_endpoint=endpoint,
            api_version=os.getenv("AZURE_OPENAI_API_VERSION", "2024-02-01"),
        )

    @classmethod
    def get_available_models(cls) -> list[ModelInfo]:
        api_key = cls.get_api_key()
        endpoint = cls._endpoint()
        if not api_key or not endpoint:
            return []
        api_version = os.getenv("AZURE_OPENAI_API_VERSION", "2024-02-01")
        response = httpx.get(
            f"{endpoint}/openai/deployments",
            params={"api-version": api_version},
            headers={"api-key": api_key},
            timeout=10.0,
        )
        response.raise_for_status()
        return [
            ModelInfo(
                id=item["id"],
                name=item.get("model") or item["id"],
                context_window=128000,
            )
            for item in response.json().get("data", [])
            if item.get("id")
        ]
    def get_model(self) -> BaseChatModel:
        return self._model
