import httpx
from langchain.chat_models import init_chat_model

from .base import ChatProvider, ModelInfo
from .registry import register


@register
class AnthropicProvider(ChatProvider):
    id = "anthropic"
    name = "Anthropic"
    base_url = "https://api.anthropic.com/v1"
    env_key = "ANTHROPIC_API_KEY"

    def __init__(self, model_name: str) -> None:
        super().__init__(model_name)
        self._model = init_chat_model(
            model=model_name,
            model_provider="anthropic",
            api_key=self.get_api_key(),
        )

    @classmethod
    def available_models(cls) -> list[ModelInfo]:
        api_key = cls.get_api_key()
        if not api_key:
            return []
        response = httpx.get(
            f"{cls.base_url}/models",
            headers={"x-api-key": api_key, "anthropic-version": "2023-06-01"},
            params={"limit": 1000},
            timeout=10.0,
        )
        response.raise_for_status()
        models = []
        for item in response.json().get("data", []):
            model_id = item.get("id")
            if model_id:
                models.append(ModelInfo(
                    id=model_id,
                    name=item.get("display_name") or model_id,
                    context_window=item.get("context_window") or 200000,
                ))
        return models
