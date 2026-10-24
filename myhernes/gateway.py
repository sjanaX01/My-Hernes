from requests import Session
from myhernes.providers.registry import get_provider
from abc import ABC
from myhernes.tools.registry import ToolRegistry
from myhernes.tools.terminal_tool import TerminalTool
from myhernes.core.generation import Conversation
from myhernes.approval import Approver
from myhernes.tools.shell import create_shell
from myhernes.tools.registry import ToolRegistry
import atexit


def ask_user(command: str) -> bool:
    return input(f"\nRun `{command}`? [y/N] ").strip().lower() == "y"


shell = create_shell()
atexit.register(shell.close)

terminal = TerminalTool(shell=shell, approver=Approver(ask_user, mode="ask"))
tools = ToolRegistry([terminal])

class Gateway(ABC):
    def __init__(self):
        self.provider = get_provider("openrouter","nvidia/nemotron-3-ultra-550b-a55b:free")
        
    def run(self):
        conversation = Conversation(self.provider, tools)
        conversation.run()