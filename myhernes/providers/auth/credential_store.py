"""Provider records in the per-user MyHernes config."""

import os
import re
from pathlib import Path

from filelock import FileLock

from myhernes.config import config, read_json


def _legacy_directory() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")) if os.name == "nt" else (
        Path.home() / ".local" / "state"
    )
    return base / "MyHernes" / "connections"


def record_lock(name: str) -> FileLock:
    """Serialize a provider's token exchange or refresh across processes."""
    if not re.fullmatch(r"[a-z0-9_-]+", name):
        raise ValueError("Invalid credential record name")
    with config.lock():
        return FileLock(str(config.state_dir / f"{name}.lock"), timeout=30, mode=0o600)


def read_record(name: str) -> dict:
    records = config.get("connections", {})
    if name in records:
        return records[name]
    if name in ("codex", "google", "anthropic"):
        legacy = read_json(_legacy_directory() / f"{name}.bin")
        if legacy:
            with config.lock():
                records = config.get("connections", {})
                if name not in records:
                    records[name] = legacy
                    config.set("connections", records)
                return records[name]
    return {}


def write_record(name: str, record: dict) -> None:
    with config.lock():
        records = config.get("connections", {})
        records[name] = record
        config.set("connections", records)
