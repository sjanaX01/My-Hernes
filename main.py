from requests import Session
from abc import ABC

from myhernes.providers.registry import get_provider
from myhernes.provider import ChatProvider

from myhernes.tools.utils.registry import ToolRegistry
from myhernes.tools.terminal import TerminalTool
from myhernes.tools.utils.registry import registry

from myhernes.core.agent import AIAgent

from config import Settings as st
import os
import logging as log
from pathlib import Path

BASE_DIR = os.path.dirname(__file__)
LOG_DIR = Path(BASE_DIR, "log_dir")
LOG_DIR.mkdir(parents=True, exist_ok=True)

if __name__ == "__main__":
    log.info("starting, model=%s, log=%s", LOG_DIR)
    tools = registry
    provider = ChatProvider(st.provider,st.model, st.api_key)
    agent = AIAgent(provider, tools)
    agent.run()
