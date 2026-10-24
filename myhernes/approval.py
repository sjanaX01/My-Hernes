# approval.py
import re
from typing import Callable

import logging
log = logging.getLogger(__name__)

# Always ask, even in "auto" mode.
DANGEROUS = [re.compile(p) for p in (
    r"\brm\s+(-\w+\s+)*-\w*[rf]\w*\s+(/|~|\*|\.\s*$)",
    r"\bmkfs\b", r"\bdd\b.*\bof=/dev/", r":\(\)\s*\{",
    r"\b(shutdown|reboot|halt|poweroff)\b",
    r"\bchmod\s+-R\s+777\s+/",
    r"\b(curl|wget)\b.*\|\s*(sudo\s+)?(ba)?sh",
    r"\bsudo\b",
)]

SAFE_PREFIXES = ("ls", "pwd", "whoami", "date", "df", "du", "cat", "head", "tail",
                 "wc", "which", "git status", "git log", "git diff", "echo")
CHAINING = re.compile(r"[;&|><`$]")      # anything that could hide a second command


class Approver:
    """Callable(command) -> bool. `ask` is supplied by the frontend (CLI, Telegram, ...)."""

    def __init__(self, ask: Callable[[str], bool], mode: str = "ask"):
        self.ask = ask
        self.mode = mode                  # "ask": confirm everything not obviously safe
                                          # "auto": confirm only dangerous commands

    def _is_dangerous(self, cmd: str) -> bool:
        return any(p.search(cmd) for p in DANGEROUS)

    def _is_safe(self, cmd: str) -> bool:
        c = cmd.strip()
        return c.startswith(SAFE_PREFIXES) and not CHAINING.search(c)

    def __call__(self, command: str) -> bool:
        if self._is_dangerous(command):
            return self.ask(f"⚠️  DANGEROUS: {command}")
        if self.mode == "auto" or self._is_safe(command):
            return True
        return self.ask(command)