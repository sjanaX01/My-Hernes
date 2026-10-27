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



# OpenAI's GET /v1/models does NOT return context-window metadata (the
# response only has id / created / owner), so documented sizes come from a
# static table. Values from OpenAI's model pages and models.dev OpenAI
# catalog, verified October 2026. Matched by model-id prefix, checked in
# order, most specific first; anything unmatched stays unknown (None).

_KNOWN_CONTEXT_WINDOWS: list[tuple[str, int]] = [
    ("gpt-5.6-cyber", 400_000),
    ("gpt-5.6", 1_050_000),
    ("gpt-5.5", 1_050_000),
    ("gpt-5.4-mini", 400_000),
    ("gpt-5.4-nano", 400_000),
    ("gpt-5.4", 1_050_000),
    ("gpt-5.3-codex-spark", 128_000),
    ("gpt-5.3", 400_000),
    ("gpt-5.2", 400_000),
    ("gpt-5.1", 400_000),
    ("gpt-5", 400_000),
    ("gpt-4.1", 1_047_576),
    ("gpt-4o", 128_000),
    ("o4", 200_000),
    ("o3", 200_000),
    ("o1", 200_000),
]


def lookup_context_window(model_id: str) -> int | None:
    """Best-effort documented context window for an OpenAI model id."""
    for prefix, tokens in _KNOWN_CONTEXT_WINDOWS:
        if model_id.startswith(prefix):
            return tokens
    return None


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
    def get_available_models(cls) -> List[ModelInfo]:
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
            ModelInfo(id=m["id"], name=m["id"], context_window=lookup_context_window(m["id"]))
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
