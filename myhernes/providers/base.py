from abc import ABC, abstractmethod
from typing import Iterator, Sequence
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage
from langchain_core.tools import BaseTool
from langchain.chat_models import BaseChatModel

class ChatProvider(ABC):
    name: str
    
    def __init__(self, model_name) -> None:
        self.model_name = model_name;
        super().__init__()
        
    @abstractmethod
    def stream(self, messages: list[BaseMessage],
               tools: Sequence[BaseTool] = ()) -> Iterator[AIMessageChunk]: ...
    
    @abstractmethod
    def invoke(self, messages: list[BaseMessage],
               tools: Sequence[BaseTool] = ()) -> AIMessage: ...

    def get_model(self) -> BaseChatModel:
        raise NotImplementedError
