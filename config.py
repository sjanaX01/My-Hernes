from dataclasses import dataclass
import json
import os
from pathlib import Path
from typing import Any

from dotenv import load_dotenv


ROOT_DIR = Path(__file__).resolve().parent
CONFIG_PATH = ROOT_DIR / "config.json"
load_dotenv(ROOT_DIR / ".env")


def _load_agent_settings() -> dict[str, Any]:
    try:
        with CONFIG_PATH.open(encoding="utf-8") as config_file:
            config = json.load(config_file)
    except FileNotFoundError:
        return {}
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Invalid JSON in {CONFIG_PATH}: {exc}") from exc

    if not isinstance(config, dict):
        raise RuntimeError(f"{CONFIG_PATH} must contain a JSON object")

    main_agent = config.get("main_agent", {})
    if not isinstance(main_agent, dict):
        raise RuntimeError('config.json field "main_agent" must be an object')

    settings = main_agent.get("settings", {})
    if not isinstance(settings, dict):
        raise RuntimeError('config.json field "main_agent.settings" must be an object')

    return settings


_AGENT_SETTINGS = _load_agent_settings()


def _setting(name: str, default: str) -> str:
    value = _AGENT_SETTINGS.get(name, default)
    if not isinstance(value, str) or not value.strip():
        raise RuntimeError(f'config.json setting "main_agent.settings.{name}" must be a non-empty string')
    return value.strip()


@dataclass(frozen=True)
class Settings:
    provider: str = _setting("provider", "google_genai")
    model: str = _setting("model", "gemini-3.5-flash-lite")
    sessions_dir: str = _setting("sessions_dir", "./sessions")
    effort: str = _setting("effort", "medium")
    approval: str = _setting("approval", "auto")
    system_prompt: str = _setting("system_prompt", "You are a helpful assistant.")
    api_key_env: str = _setting("api_key_env", "GOOGLE_API_KEY")
    api_key: str | None = os.getenv(api_key_env)
