from langchain_core.messages import ToolMessage, ToolCall
from langchain_core.tools import BaseTool, ToolException
from pydantic import ValidationError

import logging
log = logging.getLogger(__name__)

class ToolRegistry:
    def __init__(self, tools: list[BaseTool] | None = None):
        self._tools: dict[str, BaseTool] = {}
        for t in tools or []:
            self.register(t)

    def register(self, tool: BaseTool) -> None:
        self._tools[tool.name] = tool

    def all(self) -> list[BaseTool]:
        return list(self._tools.values())

    def execute(self, call: ToolCall) -> ToolMessage:
        """Run one tool call from an AIMessage.tool_calls entry. Never raises."""
        tool = self._tools.get(call["name"])
        status = "success"
        if tool is None:
            status = "error"
            log.warning("model requested unknown tool: %s", call["name"])
            content = f"Error: unknown tool '{call['name']}'"
        else:
            try:
                output = tool.invoke(call["args"])
                content = output if isinstance(output, list) and all(
                    isinstance(block, dict) and block.get("type") in {"text", "image"} for block in output
                ) else str(output)
            except ToolException as exc:
                status = "error"
                content = str(exc)
            except ValidationError:
                status = "error"
                content = "Invalid tool arguments."
            except Exception:
                status = "error"
                log.exception("tool %s crashed", call["name"])
                content = "Tool execution failed."
        return ToolMessage(content=content, tool_call_id=call["id"], name=call["name"], status=status)


HOST_ONLY_TOOL_NAMES = frozenset({"terminal", "git_status", "git_diff", "git_log", "git_commit"})

SAFE_DEFAULT_TOOL_NAMES = (
    "read_file", "list_dir", "search_files", "find_files",
    "web_search_tool", "web_fetch", "conversation_history",
)

registry = ToolRegistry()


def safe_default_registry() -> ToolRegistry:
    """Select only explicitly allowed tools from the registered catalog."""
    available = {tool.name: tool for tool in registry.all()}
    return ToolRegistry([available[name] for name in SAFE_DEFAULT_TOOL_NAMES])
