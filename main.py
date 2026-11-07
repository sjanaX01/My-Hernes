import json

from myhernes.providers.registry import get_provider
from myhernes.tools.utils.registry import ToolRegistry, registry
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
AGENT_PATH = Path(__file__).resolve().parent / "agent.json"

def generate_agent_id() -> str:
    """Generate a unique agent ID."""
    from uuid import uuid4
    return str(uuid4().hex[:8])

def _read_agent_config(path: Path) -> dict:
    try:
        with path.open(encoding="utf-8") as file:
            config = json.load(file)
    except FileNotFoundError:
        return {"agent": []}
    if not isinstance(config, dict) or not isinstance(config.get("agent"), list):
        raise ValueError(f'{path} must contain an object with an "agent" list')
    return config


def _agent_tools(names: list[str]) -> ToolRegistry:
    available = {tool.name: tool for tool in registry.all()}
    unknown = [name for name in names if name not in available]
    if unknown:
        raise ValueError(f"Unknown tools: {', '.join(unknown)}")
    return ToolRegistry([available[name] for name in names])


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
    path: Path | str = AGENT_PATH,
) -> AIAgent:
    """Build an agent, append its configuration to agent.json, and return it.

    Tools are registered tool names; None selects all tools and [] selects none.
    Provider credentials remain in the environment, outside the saved config.
    """
    path = Path(path)
    config = _read_agent_config(path)
    tool_names = list(tools) if tools is not None else [tool.name for tool in registry.all()]
    agent_tools = _agent_tools(tool_names)
    agent = AIAgent(
        id=id or generate_agent_id(),
        name=name,
        title=title,
        provider=get_provider(provider, model),
        tools=agent_tools,
        system_prompt=system_prompt,
        reasoning_effort=reasoning_effort,
        description=description,
    )
    config["agent"].append({
        "id": agent.id,
        "name": name,
        "title": title,
        "description": description,
        "provider": provider,
        "model": model,
        "tools": tool_names,
        "system_prompt": system_prompt,
        "reasoning_effort": reasoning_effort,
    })
    with path.open("w", encoding="utf-8") as file:
        json.dump(config, file, indent=2, ensure_ascii=False)
        file.write("\n")
    return agent


def load_agents(*, path: Path | str = AGENT_PATH) -> list[AIAgent]:
    """Instantiate and return every saved agent, in file order, without writing."""
    config = _read_agent_config(Path(path))
    return [
        AIAgent(
            id=item["id"],
            name=item["name"],
            title=item["title"],
            provider=get_provider(item["provider"], item["model"]),
            tools=_agent_tools(item["tools"]),
            system_prompt=item.get("system_prompt", ""),
            description=item.get("description", ""),
            reasoning_effort=item.get("reasoning_effort", st.effort),
        )
        for item in config["agent"]
    ]

if __name__ == "__main__":
    setup_logging(LOG_DIR)
    log.info("starting, model=%s, log=%s", st.model, LOG_DIR)
    agents = load_agents()
    agent = agents[0] if agents else create_agent()
    agent.run("848f6b22-61dc-41b5-be1e-18ce3bcd3fe2")
