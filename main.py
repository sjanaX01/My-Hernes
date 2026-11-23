import json
import os
import logging as log
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import RLock
from uuid import uuid4

from myhernes.providers.base import ChatProvider
from myhernes.providers.registry import get_provider
from myhernes.tools.utils.registry import ToolRegistry, registry, SAFE_DEFAULT_TOOL_NAMES
from myhernes.core.agent import AIAgent

# imports register the tools into `registry` (import side effect)

from config import Settings as st
from myhernes.utils.logging_setup import setup_logging

BASE_DIR = os.path.dirname(__file__)
LOG_DIR = Path(BASE_DIR, "log_dir")
LOG_DIR.mkdir(parents=True, exist_ok=True)
AGENT_PATH = Path(os.getenv("MYHERNES_AGENT_PATH") or Path(__file__).resolve().parent / "agent.json")
AGENT_PROFILE_LOCK = RLock()


class DuplicateAgentId(ValueError):
    pass


def generate_agent_id() -> str:
    """Generate a unique agent ID."""
    return str(uuid4().hex[:8])

def _read_agent_config(path: Path) -> dict:
    try:
        with path.open(encoding="utf-8") as file:
            config = json.load(file)
    except FileNotFoundError:
        return {"agent": []}
    if not isinstance(config, dict) or not isinstance(config.get("agent"), list):
        raise ValueError(f'{path} must contain an object with an "agent" list')
    for profile in config["agent"]:
        if not isinstance(profile, dict) or not isinstance(profile.get("id"), str):
            raise ValueError(f"{path} contains an invalid agent entry")
    return config


def _save_agent_config(path: Path, config: dict) -> None:
    temporary_path = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
            temporary_path = Path(file.name)
            json.dump(config, file, indent=2, ensure_ascii=False)
            file.write("\n")
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary_path, path)
        temporary_path = None
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


def read_agent_profiles(*, path: Path | str | None = None) -> list[dict]:
    """Read saved profiles without requiring any provider credentials."""
    with AGENT_PROFILE_LOCK:
        return _read_agent_config(Path(path or AGENT_PATH))["agent"]


def read_agent_profile(agent_id: str, *, path: Path | str | None = None) -> dict:
    for profile in read_agent_profiles(path=path):
        if profile["id"] == agent_id:
            return profile
    raise KeyError(agent_id)


def update_agent_profile(agent_id: str, changes: dict, *, path: Path | str | None = None) -> dict:
    path = Path(path or AGENT_PATH)
    with AGENT_PROFILE_LOCK:
        config = _read_agent_config(path)
        for profile in config["agent"]:
            if profile["id"] == agent_id:
                profile.update(changes)
                _save_agent_config(path, config)
                return profile
    raise KeyError(agent_id)


def _agent_tools(names: list[str]) -> ToolRegistry:
    available = {tool.name: tool for tool in registry.all()}
    unknown = [name for name in names if name not in available]
    if unknown:
        raise ValueError(f"Unknown tools: {', '.join(unknown)}")
    return ToolRegistry([available[name] for name in names])


def agent_from_profile(
    profile: dict,
    *,
    chat_provider: ChatProvider | None = None,
    system_prompt: str | None = None,
    reasoning_effort: str | None = None,
) -> AIAgent:
    tools = _agent_tools(profile["tools"])
    return AIAgent(
        id=profile["id"],
        name=profile["name"],
        title=profile.get("title", ""),
        provider=chat_provider if chat_provider is not None else get_provider(profile["provider"], profile["model"]),
        tools=tools,
        system_prompt=profile.get("system_prompt", "") if system_prompt is None else system_prompt,
        description=profile.get("description", ""),
        reasoning_effort=reasoning_effort or profile.get("reasoning_effort", st.effort),
        identity=profile.get("identity", ""),
        behavior=profile.get("behavior", ""),
        avatar=profile.get("avatar"),
    )


def create_agent(
    id: str | None = None,
    name: str = "Jine",
    title: str = "",
    provider: str = st.provider,
    tools: list[str] | None = None,
    system_prompt: str = st.system_prompt,
    description: str = "",
    *,
    model: str = st.model,
    reasoning_effort: str = st.effort,
    identity: str = "",
    behavior: str = "",
    avatar: dict | None = None,
    path: Path | str | None = None,
) -> AIAgent:
    """Build an agent, append its configuration to agent.json, and return it.

    Tools are registered tool names; None selects the read-only defaults and [] selects none.
    Provider credentials remain in the environment, outside the saved config.
    """
    path = Path(path or AGENT_PATH)
    tool_names = list(dict.fromkeys(tools)) if tools is not None else list(SAFE_DEFAULT_TOOL_NAMES)
    profile = {
        "name": name,
        "title": title,
        "description": description,
        "provider": provider,
        "model": model,
        "tools": tool_names,
        "system_prompt": system_prompt,
        "reasoning_effort": reasoning_effort,
        "identity": identity,
        "behavior": behavior,
        "avatar": avatar,
    }
    with AGENT_PROFILE_LOCK:
        config = _read_agent_config(path)
        existing_ids = {item["id"] for item in config["agent"]}
        if id is not None and id in existing_ids:
            raise DuplicateAgentId(id)
        profile["id"] = id or generate_agent_id()
        while profile["id"] in existing_ids:
            profile["id"] = generate_agent_id()
        agent = agent_from_profile(profile)
        config["agent"].append(profile)
        _save_agent_config(path, config)
    return agent


def load_agents(*, path: Path | str | None = None) -> list[AIAgent]:
    """Instantiate and return every saved agent, in file order, without writing."""
    return [agent_from_profile(profile) for profile in read_agent_profiles(path=path)]

if __name__ == "__main__":
    setup_logging(LOG_DIR)
    log.info("starting, model=%s, log=%s", st.model, LOG_DIR)
    agents = load_agents()
    agent = agents[0] if agents else create_agent()
    agent.run("848f6b22-61dc-41b5-be1e-18ce3bcd3fe2")
