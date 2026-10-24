from requests import Session
from src.myhernes.providers.registry import get_provider
from abc import ABC
from myhernes.tools.utils.registry import ToolRegistry
from src.myhernes.tools.terminal import TerminalTool
from src.myhernes.core.agent import AIAgent
from config import Settings as st
from src.myhernes.provider import ChatProvider
from src.myhernes.tools.utils.registry import registry

tools = registry

if __name__ == "__main__":
    provider = ChatProvider(st.provider,st.model, st.api_key)
    agent = AIAgent(provider, tools)
    agent.run()
