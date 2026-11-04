from langchain.chat_models import init_chat_model

from .base import ChatProvider, ModelInfo
from .model_catalog import fetch_openai_compatible_models
from .registry import register
from langchain_core.language_models.chat_models import BaseChatModel


@register
class NvidiaProvider(ChatProvider):
    id = "nvidia"
    name = "NVIDIA"
    base_url = "https://integrate.api.nvidia.com/v1"
    env_key = "NVIDIA_API_KEY"

    def __init__(self, model_name: str) -> None:
        super().__init__(model_name)
        self._model = init_chat_model(
            model=model_name,
            model_provider="openai",
            base_url=self.base_url,
            api_key=self.get_api_key(),
            # include_thoughts=True,
        )

    @classmethod
    def get_available_models(cls) -> list[ModelInfo]:
        return fetch_openai_compatible_models(cls.base_url, cls.get_api_key())
    
    
    def get_model(self) -> BaseChatModel:
            return self._model
