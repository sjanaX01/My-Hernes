from langchain_core.messages import ToolMessage, ToolCall
from langchain_core.tools import BaseTool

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
                content = str(tool.invoke(call["args"]))
            except Exception as e:
                status = "error"
                log.exception("tool %s crashed", call["name"])
                content = f"Error running {call['name']}: {e}"
        return ToolMessage(content=content, tool_call_id=call["id"], name=call["name"], status=status)
    
registry = ToolRegistry()
