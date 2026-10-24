from myhernes.providers.base import ChatProvider
from langchain.chat_models import init_chat_model
from langchain_core.messages import AIMessage
import os
from dotenv import load_dotenv

load_dotenv()


class OllamaProvider(ChatProvider):
    name = "ollama"

    def __init__(self, model_name: str) -> None:
        # Ollama runs locally; base_url defaults to http://localhost:11434
        base_url = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
        self.model = init_chat_model(
            model_name,
            model_provider="ollama",
            base_url=base_url,
        )

    def get_response(self, message) -> AIMessage:
        return self.model.invoke(message)
