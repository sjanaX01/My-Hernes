import os
from abc import ABC, abstractmethod
from typing import ClassVar, Iterator, List, Optional, Sequence, cast
import httpx
from pydantic import BaseModel
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage
from langchain_core.tools import BaseTool
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.runnables import Runnable
from langchain_core.language_models.base import LanguageModelInput

from myhernes.config import Settings
from .auth.credential_store import read_record

import logging
log = logging.getLogger(__name__)


class ModelInfo(BaseModel):
    id: str
    name: str
    context_window: Optional[int] = None


class ProviderStatus(BaseModel):
    provider_id: str
    name: str
    env_key: str
    base_url: Optional[str] = None
    configured: bool
    models: List[ModelInfo] = []




class ChatProvider(ABC):
    # Class-level metadata defined by every subclass
    id: ClassVar[str]
    name: ClassVar[str]
    base_url: ClassVar[Optional[str]] = None
    env_key: ClassVar[str]
    connection_kind: ClassVar[str] = "api_key"
    connection_path: ClassVar[str] = "/models"
    models: ClassVar[List[ModelInfo]] = []

    def __init__(self, model_id: str) -> None:
        self.model_id = model_id
        # self._model: Optional[BaseChatModel]
        super().__init__()

    # --- Class-level Introspection (Used by GET endpoints before instantiation) ---

    @classmethod
    def is_configured(cls) -> bool:
        return bool(cls.get_api_key())

    @classmethod
    def get_api_key(cls) -> Optional[str]:
        key = read_record(cls.id).get("key")
        if key:
            return key
        custom_key = os.getenv(Settings.api_key_env) if cls.id == Settings.provider and Settings.api_key_env else None
        key = custom_key or os.getenv(cls.env_key)
        return key.strip() if key and key.strip() else None

    @classmethod
    def connection_endpoint(cls) -> str | None:
        return None

    @classmethod
    def _connection_request(cls, key: str | None, endpoint: str | None) -> httpx.Response:
        return httpx.get(
            f"{cls.base_url}{cls.connection_path}", headers={"Authorization": f"Bearer {key}"}, timeout=12,
        )

    @classmethod
    def test_connection(cls, key: str | None = None, *, endpoint: str | None = None) -> None:
        """Check the supplied credentials or the saved connection against the provider."""
        if cls.connection_kind in {"api_key", "azure"}:
            key = key if key is not None else cls.get_api_key()
            if not key:
                raise ValueError("Enter an API key first.")
        cls._connection_request(key, endpoint).raise_for_status()

    @classmethod
    def to_status(cls) -> ProviderStatus:
        """Return public provider metadata and models."""
        return ProviderStatus(
            provider_id=cls.id,
            name=cls.name,
            env_key=cls.env_key,
            base_url=cls.base_url,
            configured=cls.is_configured(),
            models=cls.get_available_models(),
        )   

    @classmethod
    def get_available_models(cls) -> List[ModelInfo]:
        """
        Returns models for the UI. 
        Returns cls.models even if unconfigured so UI can display what's available,
        or change to `return cls.models if cls.is_configured() else []` if you want them hidden.
        """
        return cls.models if cls.is_configured() else []

    @classmethod
    def has_model(cls, model_id: str) -> bool:
        """Checks whether a given model_id exists in this provider's catalog."""
        return any(m.id == model_id for m in cls.models)

    # --- Instance-level Runtime Methods (Used during active Chat Session) ---

    
    def _bound(self, tools: Sequence[BaseTool]) -> Runnable[LanguageModelInput, AIMessage] | BaseChatModel:
        model = self.get_model()
        return model.bind_tools(list(tools)) if tools else model

    def stream(
        self,
        messages: list[BaseMessage],
        tools: Sequence[BaseTool] = (),
        reasoning_effort: str | None = "high"
    ) -> Iterator[AIMessageChunk]:
        yield from cast(Iterator[AIMessageChunk], self._bound(tools).stream(messages, reasoning_effort=reasoning_effort))

    def invoke(
        self,
        messages: list[BaseMessage],
        tools: Sequence[BaseTool] = (),
        reasoning_effort: str | None = "high"
    ) -> AIMessage:
        return self._bound(tools).invoke(messages, reasoning_effort=reasoning_effort)

    @abstractmethod
    def get_model(self) -> BaseChatModel:
        ...
