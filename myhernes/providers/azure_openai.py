from myhernes.config import option

import httpx
from langchain.chat_models import init_chat_model

from .base import ChatProvider, ModelInfo
from .auth.credential_store import read_record
from .registry import register
from langchain_core.language_models.chat_models import BaseChatModel


@register
class AzureOpenAIProvider(ChatProvider):
    id = "azure_openai"
    name = "Azure OpenAI"
    env_key = "AZURE_OPENAI_API_KEY"
    connection_kind = "azure"

    @classmethod
    def connection_endpoint(cls) -> str | None:
        endpoint = read_record(cls.id).get("endpoint") or option("AZURE_OPENAI_ENDPOINT", "")
        return endpoint.rstrip("/") or None

    @classmethod
    def is_configured(cls) -> bool:
        return bool(cls.get_api_key() and cls.connection_endpoint())

    @classmethod
    def to_status(cls):
        status = super().to_status()
        status.base_url = cls.connection_endpoint()
        return status

    @classmethod
    def _connection_request(cls, key, endpoint):
        endpoint = endpoint or cls.connection_endpoint()
        if not endpoint:
            raise ValueError("Enter an Azure OpenAI resource URL first.")
        return httpx.get(f"{endpoint}/openai/v1/models", headers={"api-key": key}, timeout=12)

    def __init__(self, model_name: str) -> None:
        super().__init__(model_name)
        endpoint = self.connection_endpoint()
        if not endpoint:
            raise ValueError("AZURE_OPENAI_ENDPOINT must be set for Azure OpenAI")
        self._model = init_chat_model(
            model=model_name,
            model_provider="azure_openai",
            api_key=self.get_api_key(),
            azure_endpoint=endpoint,
            azure_deployment=model_name,
            api_version=option("AZURE_OPENAI_API_VERSION", "2024-02-01"),
        )

    @classmethod
    def get_available_models(cls) -> list[ModelInfo]:
        deployment = read_record(cls.id).get("deployment")
        if deployment:
            return [ModelInfo(id=deployment, name=deployment)]
        api_key = cls.get_api_key()
        endpoint = cls.connection_endpoint()
        if not api_key or not endpoint:
            return []
        api_version = option("AZURE_OPENAI_API_VERSION", "2024-02-01")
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
