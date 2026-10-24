from myhernes.providers.base import ChatProvider
from langchain.chat_models import init_chat_model
from langchain_core.messages import AIMessage
import os
from dotenv import load_dotenv

load_dotenv()


class AzureOpenAIProvider(ChatProvider):
    name = "azure_openai"

    def __init__(self, model_name: str) -> None:
        self.model = init_chat_model(
            model_name,
            model_provider="azure_openai",
            api_key=os.getenv("AZURE_OPENAI_API_KEY"),
            azure_endpoint=os.getenv("AZURE_OPENAI_ENDPOINT"),
            api_version=os.getenv("AZURE_OPENAI_API_VERSION", "2024-02-01"),
        )

    def get_response(self, message) -> AIMessage:
        return self.model.invoke(message)
