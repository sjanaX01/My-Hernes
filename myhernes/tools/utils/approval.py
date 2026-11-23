from typing import Callable


class Approver:
    """Require an explicit approval for each shell command."""

    def __init__(self, ask: Callable[[str], bool], mode: str = "ask"):
        self.ask = ask
        self.mode = mode

    def __call__(self, command: str) -> bool:
        return self.mode == "ask" and self.ask(command)
