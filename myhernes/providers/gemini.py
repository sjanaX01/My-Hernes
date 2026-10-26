from typing import Iterator, Sequence
from langchain.chat_models import init_chat_model
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage
from langchain_core.runnables import Runnable
from langchain_core.tools import BaseTool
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

    def __init__(self, model_name: str) -> None:
        super().__init__(model_name)
        self._model = init_chat_model(
            model=model_name,
            model_provider="google_genai",
            api_key=self.get_api_key(),
        )

    @classmethod
    def available_models(cls) -> list[ModelInfo]:
        api_key = cls.get_api_key()
        if not api_key:
            return []
        response = httpx.get(
            f"{cls.base_url}/models",
            params={"key": api_key, "pageSize": 1000},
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
                    context_window=item.get("inputTokenLimit") or 128000,
                ))
        return models
    
    def _bound(self, tools: Sequence[BaseTool]) -> Runnable:
            return self._model.bind_tools(list(tools)) if tools else self._model
    
    def stream(
        self,
        messages: list[BaseMessage],
        tools: Sequence[BaseTool] = (),
    ) -> Iterator[AIMessageChunk]:
        yield from self._bound(tools).stream(messages)

    def invoke(
        self,
        messages: list[BaseMessage],
        tools: Sequence[BaseTool] = (),
    ) -> AIMessage:
        return self._bound(tools).invoke(messages)

    def get_model(self) -> BaseChatModel:
        return self._model
