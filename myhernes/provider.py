from abc import ABC, abstractmethod
from typing import Iterator, Sequence
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage
from langchain_core.tools import BaseTool
from langchain.chat_models import BaseChatModel
from langchain.chat_models import BaseChatModel, init_chat_model
from langchain_core.runnables import Runnable

import logging
log = logging.getLogger(__name__)

class ChatProvider(ABC):
    def __init__(self,provider:str, model_name: str, api_key: str) -> None:
        self._model = init_chat_model(
                model_name,
                model_provider=provider,
                api_key=api_key
            );
        super().__init__()
        
    def _bound(self, tools: Sequence[BaseTool])-> Runnable:
            return self._model.bind_tools(list(tools)) if tools else self._model
    
    def stream(self, messages: list[BaseMessage], tools: Sequence[BaseTool]=()) -> Iterator[AIMessageChunk]:
        yield from self._bound(tools).stream(messages)

    def invoke(self, messages: list[BaseMessage], tools: Sequence[BaseTool]=()) -> AIMessage:
        return self._bound(tools).invoke(messages)
    
    def get_model(self) -> BaseChatModel:
        return self._model

