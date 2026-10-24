from myhernes.providers.base import ChatProvider
from langchain.chat_models import init_chat_model
from langchain_core.messages import AIMessage
import os
from dotenv import load_dotenv

load_dotenv()


class AnthropicProvider(ChatProvider):
    name = "anthropic"

    def __init__(self, model_name: str) -> None:
        self.model = init_chat_model(
            model_name,
            model_provider="anthropic",
            api_key=os.getenv("ANTHROPIC_API_KEY"),
        )

    def get_response(self, message) -> AIMessage:
        return self.model.invoke(message)
