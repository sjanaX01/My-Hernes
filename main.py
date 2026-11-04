from requests import Session
from abc import ABC

from myhernes.providers.registry import get_provider
from myhernes.tools.utils.registry import registry
from myhernes.core.agent import AIAgent

# imports register the tools into `registry` (import side effect)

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
    provider = get_provider(st.provider,st.model)
    agent = AIAgent(provider, tools, st.system_prompt)
    agent.run("848f6b22-61dc-41b5-be1e-18ce3bcd3fe2")
