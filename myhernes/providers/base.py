import os
from abc import ABC, abstractmethod
from typing import ClassVar, Iterator, List, Optional, Sequence
from dotenv import load_dotenv
from pydantic import BaseModel
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage
from langchain_core.tools import BaseTool
from langchain_core.language_models.chat_models import BaseChatModel

load_dotenv()

import logging
log = logging.getLogger(__name__)

# ==========================================
# Pydantic Schemas for API Serialization
# ==========================================

class ModelInfo(BaseModel):
    id: str
    name: str
    context_window: int = 128000


class ProviderStatus(BaseModel):
    id: str
    name: str
    env_key: str
    base_url: Optional[str] = None
    is_configured: bool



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

    def __init__(self, model_name: str) -> None:
        self.model_name = model_name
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
        """Returns provider metadata + live .env configuration status."""
        return ProviderStatus(
            id=cls.id,
            name=cls.name,
            env_key=cls.env_key,
            base_url=cls.base_url,
            is_configured=cls.is_configured(),
        )

    @classmethod
    def available_models(cls) -> List[ModelInfo]:
        """Returns all models registered under this provider formatted for the UI."""
        raise NotImplementedError

    @classmethod
    def has_model(cls, model_id: str) -> bool:
        """Checks whether a given model_id exists in this provider's catalog."""
        return any(m.id == model_id for m in cls.models)

    # --- Instance-level Runtime Methods (Used during active Chat Session) ---

    @abstractmethod
    def stream(
        self,
        messages: list[BaseMessage],
        tools: Sequence[BaseTool] = (),
    ) -> Iterator[AIMessageChunk]:
        ...

    @abstractmethod
    def invoke(
        self,
        messages: list[BaseMessage],
        tools: Sequence[BaseTool] = (),
    ) -> AIMessage:
        ...

    @abstractmethod
    def get_model(self) -> BaseChatModel:
        ...
