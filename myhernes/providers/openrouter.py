from typing import Iterator, Sequence
from myhernes.providers.base import ChatProvider
from langchain.chat_models import BaseChatModel, init_chat_model
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage, HumanMessage
from langchain_core.tools import BaseTool
from langchain_core.runnables import Runnable

import os

from dotenv import load_dotenv
from .registry import register

load_dotenv()

@register
class OpenRouterProvider(ChatProvider):
    name = "openrouter"
    
    def __init__(self, model_name: str) -> None:
        self._model = init_chat_model(
            model_name,
            model_provider="openrouter",
            api_key=os.getenv("OPENROUTER_API_KEY"),
            )
        
    def _bound(self, tools: Sequence[BaseTool])-> Runnable:
        return self._model.bind_tools(list(tools)) if tools else self._model

    def stream(self, messages: list[BaseMessage], tools: Sequence[BaseTool]=()) -> Iterator[AIMessageChunk]:
        yield from self._bound(tools).stream(messages)

    def invoke(self, messages: list[BaseMessage], tools: Sequence[BaseTool]=()) -> AIMessage:
        return self._bound(tools).invoke(messages)
    
    def get_model(self) -> BaseChatModel:
        return self._model