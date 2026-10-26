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
class OpenAIProvider(ChatProvider):
    id = "openai"
    name = "OpenAI"
    base_url = "https://api.openai.com/v1"
    env_key = "OPENAI_API_KEY"

    def __init__(self, model_name: str) -> None:
        super().__init__(model_name)
        self._model = init_chat_model(
            model=model_name,
            model_provider="openai",
            api_key=self.get_api_key(),
        )

    @classmethod
    def available_models(cls) -> List[ModelInfo]:
        """Queries https://api.openai.com/v1/models using OPENAI_API_KEY."""
        api_key = cls.get_api_key()
        if not api_key:
            return []

        response = httpx.get(
            f"{cls.base_url}/models",
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=10.0,
        )
        response.raise_for_status()
        data = response.json().get("data", [])

        # Filter to chat/GPT/o-series models
        chat_prefixes = ("gpt-", "o1", "o3", "o4", "chatgpt-")
        return [
            ModelInfo(id=m["id"], name=m["id"], context_window=128000)
            for m in data
            if m.get("id", "").startswith(chat_prefixes)
        ]

    def _bound(self, tools: Sequence[BaseTool]) -> Runnable:
        return self._model.bind_tools(list(tools)) if tools else self._model

    def stream(self, messages: list[BaseMessage], tools: Sequence[BaseTool] = ()) -> Iterator[AIMessageChunk]:
        yield from self._bound(tools).stream(messages)

    def invoke(self, messages: list[BaseMessage], tools: Sequence[BaseTool] = ()) -> AIMessage:
        return self._bound(tools).invoke(messages)

    def get_model(self) -> BaseChatModel:
        return self._model
