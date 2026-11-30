"""Settings, agent profiles, and provider credentials for the local user."""

import json
import os
from dataclasses import asdict, dataclass
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from typing import Any

from dotenv import load_dotenv
from filelock import FileLock


ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")


def private_directory(path: Path) -> None:
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction()):
        raise PermissionError("MyHernes config requires a private directory.")
    if os.name != "nt":
        path.chmod(0o700)
        return

    import ntsecuritycon
    import win32api
    import win32con
    import win32security as security

    token = security.OpenProcessToken(win32api.GetCurrentProcess(), win32con.TOKEN_QUERY)
    try:
        user = security.GetTokenInformation(token, security.TokenUser)[0]
    finally:
        token.Close()
    permissions = security.ACL()
    permissions.AddAccessAllowedAceEx(
        security.ACL_REVISION, win32con.OBJECT_INHERIT_ACE | win32con.CONTAINER_INHERIT_ACE,
        ntsecuritycon.FILE_ALL_ACCESS, user,
    )
    security.SetNamedSecurityInfo(
        str(path), security.SE_FILE_OBJECT,
        security.DACL_SECURITY_INFORMATION | security.PROTECTED_DACL_SECURITY_INFORMATION,
        None, None, permissions, None,
    )


def read_json(path: Path) -> dict:
    try:
        with path.open(encoding="utf-8") as file:
            data = json.load(file)
    except FileNotFoundError:
        return {}
    except (json.JSONDecodeError, UnicodeError):
        raise ValueError(f"Invalid configuration in {path}") from None
    if not isinstance(data, dict):
        raise ValueError(f"{path} must contain a JSON object")
    return data


def write_json(path: Path, data: dict, *, temporary_dir: Path | None = None) -> None:
    temporary = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=temporary_dir or path.parent, delete=False) as file:
            temporary = Path(file.name)
            json.dump(data, file, indent=2, ensure_ascii=False)
            file.write("\n")
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


class ConfigManager:
    def __init__(self, directory: Path | None = None):
        self.directory = directory
        self._locks: dict[Path, FileLock] = {}
        self._lock_guard = Lock()

    @property
    def config_file(self) -> Path:
        return (self.directory or Path.home()) / "myhernes.config.json"

    @property
    def state_dir(self) -> Path:
        return self.directory or Path.home() / ".myhernes"

    def lock(self) -> FileLock:
        path = self.state_dir / "config.json"
        if path.parent.is_symlink() or (hasattr(path.parent, "is_junction") and path.parent.is_junction()):
            raise PermissionError("MyHernes config requires a private directory.")
        with self._lock_guard:
            if path not in self._locks or not path.parent.is_dir():
                private_directory(path.parent)
                self._locks[path] = FileLock(str(path) + ".lock", timeout=30, mode=0o600)
            return self._locks[path]

    def get(self, key: str, default: Any = None) -> Any:
        previous = self.state_dir / "config.json"
        if not self.config_file.exists() and not previous.exists():
            return default
        with self.lock():
            if not self.config_file.exists():
                write_json(self.config_file, read_json(previous), temporary_dir=self.state_dir)
            return read_json(self.config_file).get(key, default)

    def set(self, key: str, value: Any) -> None:
        with self.lock():
            path = self.config_file
            data = read_json(path if path.exists() else self.state_dir / "config.json")
            data[key] = value
            write_json(path, data, temporary_dir=self.state_dir)


config = ConfigManager()


def option(name: str, default: str | None = None) -> str | None:
    """Read an integration option, including legacy environment-based installs."""
    return config.get("options", {}).get(name, os.getenv(name, default))


def _agent_defaults() -> dict:
    settings = config.get("main_agent")
    if settings is None:
        legacy = read_json(ROOT_DIR / "config.json")
        if "main_agent" in legacy:
            with config.lock():
                settings = config.get("main_agent")
                if settings is None:
                    settings = legacy["main_agent"]
                    config.set("main_agent", settings)
        else:
            settings = {}
    if not isinstance(settings, dict) or not isinstance(settings.get("settings", {}), dict):
        raise ValueError("main_agent.settings must be an object")
    return settings.get("settings", {})


_AGENT_SETTINGS = _agent_defaults()


def _setting(name: str, default: str) -> str:
    value = _AGENT_SETTINGS.get(name, default)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f'main_agent.settings.{name} must be a non-empty string')
    return value.strip()


@dataclass(frozen=True)
class Settings:
    provider: str = _setting("provider", "google_genai")
    model: str = _setting("model", "gemini-3.5-flash-lite")
    sessions_dir: str = _setting("sessions_dir", str(
        ROOT_DIR / "sessions" if (ROOT_DIR / "sessions").is_dir() else config.state_dir / "sessions"
    ))
    effort: str = _setting("effort", "medium")
    approval: str = _setting("approval", "ask")
    system_prompt: str = _setting("system_prompt", "You are a helpful assistant.")
    api_key_env: str | None = _setting("api_key_env", "") if "api_key_env" in _AGENT_SETTINGS else None


def initialize_settings() -> None:
    with config.lock():
        if config.get("main_agent") is None:
            defaults = {key: value for key, value in asdict(Settings()).items() if value is not None}
            config.set("main_agent", {"settings": defaults})
