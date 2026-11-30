from typing import List
from langchain.chat_models import init_chat_model
from langchain_core.language_models.chat_models import BaseChatModel
from .base import ChatProvider, ModelInfo
from .registry import register
import httpx

@register
class OpenRouterProvider(ChatProvider):
    id = "openrouter"
    name = "OpenRouter"
    base_url = "https://openrouter.ai/api/v1"
    env_key = "OPENROUTER_API_KEY"
    connection_path = "/key"

    def __init__(self, model_name: str) -> None:
        super().__init__(model_name)
        self._model = init_chat_model(
            model=model_name,
            model_provider="openai",  # OpenRouter uses OpenAI-compatible chat completions
            base_url=self.base_url,
            api_key=self.get_api_key(),
        )

    @classmethod
    def get_available_models(cls) -> List[ModelInfo]:
        """Dynamically fetches available models from OpenRouter's live API."""
        api_key = cls.get_api_key()
        if not api_key:
            return []

        response = httpx.get(
            f"{cls.base_url}/models",
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=10.0,
        )
        response.raise_for_status()
        payload = response.json()

        models: List[ModelInfo] = []
        for item in payload.get("data", []):
            model_id = item.get("id")
            if not model_id:
                continue
            models.append(
                ModelInfo(
                    id=model_id,
                    name=item.get("name", model_id),
                    context_window=item.get("context_length"),
                )
            )
        return models

    def get_model(self) -> BaseChatModel:
        return self._model
