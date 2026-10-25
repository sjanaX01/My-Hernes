from requests import Session
from abc import ABC

from myhernes.providers.registry import get_provider
from myhernes.provider import ChatProvider

from myhernes.tools.utils.registry import ToolRegistry
from myhernes.tools.terminal import TerminalTool
from myhernes.tools.utils.registry import registry

from myhernes.core.agent import AIAgent

# imports register the tools into `registry` (import side effect)
# note: nothing imported web_search before, so the model never saw that tool
from myhernes.tools.web import WebSearchTool, WebFetchTool          # web_search_tool, web_fetch
from myhernes.tools.files import ReadFileTool, ListDirTool, WriteFileTool
from myhernes.tools.files import EditFileTool, SearchFilesTool, FindFilesTool
from myhernes.tools.memory import AgentMemoryTool                   # registers memory
from myhernes.tools.git_tools import GitStatusTool, GitDiffTool, GitLogTool, GitCommitTool  # git_*
from myhernes.tools.plan import PlanTool                  # registers plan

from config import Settings as st
from myhernes.utils.logging_setup import setup_logging
import os
import logging as log
from pathlib import Path

BASE_DIR = os.path.dirname(__file__)
LOG_DIR = Path(BASE_DIR, "log_dir")
LOG_DIR.mkdir(parents=True, exist_ok=True)

if __name__ == "__main__":
    setup_logging(LOG_DIR)
    log.info("starting, model=%s, log=%s", st.model, LOG_DIR)
    tools = registry
    provider = ChatProvider(st.provider,st.model, st.api_key)
    agent = AIAgent(provider, tools)
    agent.run()
