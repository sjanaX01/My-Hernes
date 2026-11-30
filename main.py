import os
import logging as log
from contextlib import contextmanager, nullcontext
from pathlib import Path
from threading import RLock
from typing import Callable
from uuid import uuid4

from myhernes.providers.base import ChatProvider
from myhernes.providers.registry import get_provider
from myhernes.tools.clarify import ClarifyTool
from myhernes.tools.utils.approved import ApprovedTool
from myhernes.tools.utils.registry import HOST_ONLY_TOOL_NAMES, SAFE_DEFAULT_TOOL_NAMES, ToolRegistry, registry
from myhernes.core.agent import AIAgent

# imports register the tools into `registry` (import side effect)

from myhernes.config import ROOT_DIR, Settings as st, config as user_config, initialize_settings, read_json, write_json
from myhernes.utils.logging_setup import setup_logging

BASE_DIR = os.path.dirname(__file__)
LOG_DIR = Path(BASE_DIR, "log_dir")
LOG_DIR.mkdir(parents=True, exist_ok=True)
AGENT_PATH = os.getenv("MYHERNES_AGENT_PATH")
AGENT_PROFILE_LOCK = RLock()
BUILT_IN_AGENT_ID = "myhernes-default"


class DuplicateAgentId(ValueError):
    pass


class BuiltInAgentDeletion(ValueError):
    pass


def generate_agent_id() -> str:
    """Generate a unique agent ID."""
    return str(uuid4().hex[:8])

def _read_agent_config(path: Path | None) -> dict:
    if path is None:
        config = user_config.get("agents")
        if config is None:
            config = _read_agent_config(ROOT_DIR / "agent.json")
            _save_agent_config(None, config)
    else:
        config = read_json(path) if path.exists() else {"agent": []}
    if not isinstance(config, dict) or not isinstance(config.get("agent"), list):
        raise ValueError(f'{path} must contain an object with an "agent" list')
    ids: set[str] = set()
    for profile in config["agent"]:
        if not isinstance(profile, dict) or not isinstance(profile.get("id"), str) or not profile["id"]:
            raise ValueError(f"{path} contains an invalid agent entry")
        if profile["id"] in ids:
            raise ValueError(f"{path} contains duplicate agent IDs")
        ids.add(profile["id"])
    for key in ("built_in_agent_id", "default_agent_id"):
        if key in config and (not isinstance(config[key], str) or config[key] not in ids):
            raise ValueError(f"{path} has an invalid {key}")
    return config


def _save_agent_config(path: Path | None, config: dict) -> None:
    if path is None:
        user_config.set("agents", config)
    else:
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        write_json(path, config)


@contextmanager
def _agent_store(path: Path | str | None):
    override = path or AGENT_PATH
    resolved = Path(override) if override else None
    with AGENT_PROFILE_LOCK, user_config.lock() if resolved is None else nullcontext():
        yield resolved


def read_agent_registry(*, path: Path | str | None = None) -> dict:
    """Load profiles and add the built-in agent to old or new stores once."""
    with _agent_store(path) as path:
        if path is None:
            initialize_settings()
        config = _read_agent_config(path)
        if "built_in_agent_id" in config and "default_agent_id" in config:
            return config

        if "built_in_agent_id" not in config:
            existing = {profile["id"] for profile in config["agent"]}
            built_in_id = BUILT_IN_AGENT_ID
            while built_in_id in existing:
                built_in_id = generate_agent_id()
            config["agent"].append({
                "id": built_in_id, "name": "MyHernes", "provider": st.provider,
                "model": st.model, "tools": list(SAFE_DEFAULT_TOOL_NAMES),
                "system_prompt": st.system_prompt, "reasoning_effort": st.effort,
                "title": "", "description": "", "identity": "", "behavior": "",
                "avatar": None, "allow_shared_workspace": False,
            })
            config["built_in_agent_id"] = built_in_id
        config.setdefault("default_agent_id", config["built_in_agent_id"])
        _save_agent_config(path, config)
        return config


def set_default_agent(agent_id: str, *, path: Path | str | None = None) -> str:
    with _agent_store(path) as path:
        config = _read_agent_config(path)
        if not any(profile["id"] == agent_id for profile in config["agent"]):
            raise KeyError(agent_id)
        if config.get("default_agent_id") != agent_id:
            config["default_agent_id"] = agent_id
            _save_agent_config(path, config)
        return agent_id


def read_agent_profiles(*, path: Path | str | None = None) -> list[dict]:
    """Read saved profiles without requiring any provider credentials."""
    with _agent_store(path) as path:
        return _read_agent_config(path)["agent"]


def read_agent_profile(agent_id: str, *, path: Path | str | None = None) -> dict:
    for profile in read_agent_profiles(path=path):
        if profile["id"] == agent_id:
            return profile
    raise KeyError(agent_id)


def update_agent_profile(agent_id: str, changes: dict, *, path: Path | str | None = None) -> dict:
    with _agent_store(path) as path:
        config = _read_agent_config(path)
        for profile in config["agent"]:
            if profile["id"] == agent_id:
                profile.update(changes)
                _save_agent_config(path, config)
                return profile
    raise KeyError(agent_id)


def delete_agent_profile(agent_id: str, *, path: Path | str | None = None) -> str:
    with _agent_store(path) as path:
        config = read_agent_registry(path=path)
        if agent_id == config["built_in_agent_id"]:
            raise BuiltInAgentDeletion(agent_id)
        remaining = [profile for profile in config["agent"] if profile["id"] != agent_id]
        if len(remaining) == len(config["agent"]):
            raise KeyError(agent_id)
        config["agent"] = remaining
        if config["default_agent_id"] == agent_id:
            config["default_agent_id"] = config["built_in_agent_id"]
        _save_agent_config(path, config)
        return config["default_agent_id"]


def _agent_tools(names: list[str], terminal_approval: Callable[[str], bool] | None = None) -> ToolRegistry:
    available = {tool.name: tool for tool in registry.all()}
    unknown = [name for name in names if name not in available]
    if unknown:
        raise ValueError(f"Unknown tools: {', '.join(unknown)}")
    tools = ToolRegistry()
    for name in names:
        if name in HOST_ONLY_TOOL_NAMES:
            continue
        tool = available[name]
        if isinstance(tool, ApprovedTool):
            if terminal_approval is None:
                continue
            bindings = {"approver": terminal_approval}
            if isinstance(tool, ClarifyTool):
                bindings["answer"] = getattr(terminal_approval, "take_response", None)
            tool = tool.model_copy(update=bindings)
        tools.register(tool)
    if "terminal" in names and terminal_approval is not None:
        tools.register(available["terminal"].model_copy(update={"workspace_approver": terminal_approval}))
    return tools


def agent_from_profile(
    profile: dict,
    *,
    chat_provider: ChatProvider | None = None,
    system_prompt: str | None = None,
    reasoning_effort: str | None = None,
    context_window: int | None = None,
    terminal_approval: Callable[[str], bool] | None = None,
) -> AIAgent:
    tools = _agent_tools(profile["tools"], terminal_approval)
    return AIAgent(
        id=profile["id"],
        name=profile["name"],
        title=profile.get("title", ""),
        provider=chat_provider if chat_provider is not None else get_provider(profile["provider"], profile["model"]),
        tools=tools,
        system_prompt=profile.get("system_prompt", "") if system_prompt is None else system_prompt,
        description=profile.get("description", ""),
        reasoning_effort=reasoning_effort or profile.get("reasoning_effort", "low"),
        identity=profile.get("identity", ""),
        behavior=profile.get("behavior", ""),
        avatar=profile.get("avatar"),
        allow_shared_workspace=profile.get("allow_shared_workspace") is True,
        context_window=context_window,
    )


def create_agent(
    name: str = "MyHernes",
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
    allow_shared_workspace: bool = False,
    path: Path | str | None = None,
    id: str | None = None,
) -> AIAgent:
    """Build an agent and save its profile in the user configuration.

    Tools are registered tool names; None selects the read-only defaults and [] selects none.
    Provider credentials are stored separately from the profile.
    """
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
        "allow_shared_workspace": allow_shared_workspace,
    }
    with _agent_store(path) as path:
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
    config = read_agent_registry()
    agent = agent_from_profile(read_agent_profile(config["default_agent_id"]))
    agent.run()
