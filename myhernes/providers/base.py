import os
from abc import ABC, abstractmethod
from typing import ClassVar, Iterator, List, Optional, Sequence, cast
from dotenv import load_dotenv
from pydantic import BaseModel
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage
from langchain_core.tools import BaseTool
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.runnables import Runnable
from langchain_core.language_models.base import LanguageModelInput

load_dotenv()

import logging
log = logging.getLogger(__name__)

# ==========================================
# Pydantic Schemas for API Serialization
# ==========================================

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



# ==========================================
# Abstract Base ChatProvider
# ==========================================

class ChatProvider(ABC):
    # Class-level metadata defined by every subclass
    id: ClassVar[str]
    name: ClassVar[str]
    base_url: ClassVar[Optional[str]] = None
    env_key: ClassVar[str]
    models: ClassVar[List[ModelInfo]] = []

    def __init__(self, model_id: str) -> None:
        self.model_id = model_id
        # self._model: Optional[BaseChatModel]
        super().__init__()

    # --- Class-level Introspection (Used by GET endpoints before instantiation) ---

    @classmethod
    def is_configured(cls) -> bool:
        """Dynamically checks .env / os.environ to see if this provider's API key is set."""
        val = os.getenv(cls.env_key)
        return bool(val and val.strip() != "")

    @classmethod
    def get_api_key(cls) -> Optional[str]:
        """Helper to fetch the configured key from environment."""
        return os.getenv(cls.env_key)

    @classmethod
    def to_status(cls) -> ProviderStatus:
        """Returns provider metadata + live .env configuration status + models."""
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
        reasoning_effort: str | None = "low"
    ) -> Iterator[AIMessageChunk]:
        yield from cast(Iterator[AIMessageChunk], self._bound(tools).stream(messages, reasoning_effort=reasoning_effort))

    def invoke(
        self,
        messages: list[BaseMessage],
        tools: Sequence[BaseTool] = (),
        reasoning_effort: str | None = "medium"
    ) -> AIMessage:
        return self._bound(tools).invoke(messages, reasoning_effort=reasoning_effort)

    @abstractmethod
    def get_model(self) -> BaseChatModel:
        ...
