"""ChatGPT plan inference through the public, streaming Responses API."""
from collections.abc import Iterator, Sequence

import httpx
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage, message_chunk_to_message
from langchain_core.tools import BaseTool
from langchain_openai import ChatOpenAI

from .auth import codex_session
from .base import ChatProvider, ModelInfo
from .registry import register


@register
class CodexProvider(ChatProvider):
    id = "codex"
    name = "ChatGPT (Codex)"
    env_key = ""
    base_url = codex_session.RESOURCE
    connection_kind = "oauth"

    @classmethod
    def is_configured(cls) -> bool:
        return codex_session.connection_status()["configured"]

    @classmethod
    def _connection_request(cls, key, endpoint):
        return httpx.get(cls.base_url + "/models", headers={
            "Authorization": "Bearer " + codex_session.access_token(),
        }, timeout=8)

    @classmethod
    def get_available_models(cls) -> list[ModelInfo]:
        if not cls.is_configured():
            return []
        result = cls._connection_request(None, None)
        result.raise_for_status()
        return [
            ModelInfo(id=m["slug"], name=m.get("display_name") or m["slug"])
            for m in result.json().get("models", []) if m.get("visibility") == "list" and m.get("slug")
        ]

    def get_model(self) -> ChatOpenAI:
        return ChatOpenAI(
            model=self.model_id, api_key=codex_session.access_token, base_url=self.base_url,
            use_responses_api=True, use_previous_response_id=False, store=False, streaming=True,
            output_version="responses/v1", include=["reasoning.encrypted_content"],
            max_retries=0, timeout=60,
        )

    def stream(self, messages: list[BaseMessage], tools: Sequence[BaseTool] = (),
               reasoning_effort: str | None = "high") -> Iterator[AIMessageChunk]:
        completed = False
        options = {"reasoning": {"effort": reasoning_effort}} if reasoning_effort else {}
        try:
            for chunk in self._bound(tools).stream(messages, **options):
                state = chunk.response_metadata.get("status")
                if state == "incomplete":
                    raise codex_session.ConnectionFailure("ChatGPT returned a partial response. Try again.")
                if state == "completed":
                    completed = True
                yield chunk
        except codex_session.ConnectionFailure:
            raise
        except Exception:
            raise codex_session.ConnectionFailure(
                "ChatGPT could not finish this request. Check the connection and plan usage."
            ) from None
        if not completed:
            raise codex_session.ConnectionFailure("The ChatGPT response was interrupted. Try again.")

    def invoke(self, messages: list[BaseMessage], tools: Sequence[BaseTool] = (),
               reasoning_effort: str | None = "high") -> AIMessage:
        combined = None
        for chunk in self.stream(messages, tools, reasoning_effort):
            combined = chunk if combined is None else combined + chunk
        return message_chunk_to_message(combined)
