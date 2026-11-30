"""Public chat representation shared by streamed messages and stored history."""
from typing import Annotated, Any, Literal

from langchain_core.messages import BaseMessage
from pydantic import BaseModel, ConfigDict, Field


class TextPart(BaseModel):
    type: Literal["text", "reasoning"]
    text: str


class ToolPart(BaseModel):
    type: Literal["tool"] = "tool"
    id: str
    name: str
    args: dict[str, Any] = Field(default_factory=dict)
    output: str | None = None
    status: Literal["running", "done", "error"] = "running"


class AttachmentPart(BaseModel):
    type: Literal["image", "file"]
    filename: str
    mime_type: str


MessagePart = Annotated[TextPart | ToolPart | AttachmentPart, Field(discriminator="type")]


class ChatMessage(BaseModel):
    id: str
    role: Literal["user", "assistant"]
    content: str
    parts: list[MessagePart]
    provider_id: str | None = None
    model: str | None = None


class SessionHistory(BaseModel):
    session_id: str
    name: str | None
    provider_id: str
    model: str
    agent_id: str | None = None
    model_override: bool = True
    is_primary: bool = False
    branched_from: dict[str, str] | None = None
    messages: list[ChatMessage]


class EventData(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class SelectionData(EventData):
    provider_id: str
    model: str


class SessionData(SelectionData):
    session_id: str
    agent_id: str | None = None
    model_override: bool = True


class MessageStartData(SelectionData):
    message_id: str


class DeltaData(EventData):
    message_id: str
    text: str


class ToolStartData(EventData):
    message_id: str
    id: str
    name: str
    args: dict[str, Any]


class TerminalApprovalData(EventData):
    session_id: str
    approval_id: str
    command: str
    cwd: str
    timeout: int
    tool: str | None = Field(default=None, exclude_if=lambda value: value is None)
    question: str | None = Field(default=None, exclude_if=lambda value: value is None)
    choices: list[str] | None = Field(default=None, exclude_if=lambda value: value is None)


class ToolEndData(EventData):
    message_id: str
    id: str
    name: str
    output: str
    is_error: bool


class MessageCompleteData(EventData):
    message: ChatMessage


class TurnCompleteData(EventData):
    message_id: str
    content: str
    usage: dict[str, Any]


class StepLimitData(EventData):
    max_steps: int


class ErrorData(EventData):
    message: str


EVENT_DATA = {
    "session": SessionData, "message_start": MessageStartData,
    "text_delta": DeltaData, "reasoning_delta": DeltaData,
    "tool_start": ToolStartData, "tool_end": ToolEndData,
    "terminal_approval": TerminalApprovalData,
    "message_complete": MessageCompleteData, "turn_complete": TurnCompleteData,
    "step_limit": StepLimitData, "error": ErrorData,
}


def chat_event(event_type: str, data: dict[str, Any]) -> dict[str, Any]:
    """Reject an invalid payload before it crosses the public stream boundary."""
    payload = EVENT_DATA[event_type].model_validate(data)
    return {"type": event_type, "data": payload.model_dump(mode="json")}


def message_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            block if isinstance(block, str) else block.get("text", "")
            for block in content
            if isinstance(block, str) or isinstance(block, dict) and block.get("type") == "text"
        )
    return "" if content is None else str(content)


def chat_message_id(message: BaseMessage, index: int) -> str:
    return message.id or f"msg-{index}"


def chat_messages(messages: list[BaseMessage]) -> list[ChatMessage]:
    rows: list[ChatMessage] = []
    calls: dict[str, ToolPart] = {}
    for index, message in enumerate(messages):
        if message.type == "tool":
            call_id = getattr(message, "tool_call_id", "")
            step = calls.get(call_id)
            if step is None and rows and rows[-1].role == "assistant":
                step = ToolPart(id=call_id or f"tool-{index}", name=message.name or "tool")
                rows[-1].parts.append(step)
            if step is not None:
                step.output = message_text(message.content)
                step.status = "error" if getattr(message, "status", "") == "error" else "done"
            continue
        if message.type not in {"human", "ai"}:
            continue

        parts: list[MessagePart] = []
        saved_parts = message.response_metadata.get("chat_parts")
        if message.type == "ai" and isinstance(saved_parts, list):
            parts = [TextPart.model_validate(part) for part in saved_parts]
        elif message.type == "ai":
            for block in message.content_blocks:
                if block.get("type") == "reasoning" and block.get("reasoning"):
                    parts.append(TextPart(type="reasoning", text=block["reasoning"]))
                elif block.get("type") == "text" and block.get("text"):
                    parts.append(TextPart(type="text", text=block["text"]))
            extra = message.additional_kwargs
            reasoning = extra.get("reasoning_content") or extra.get("reasoning")
            if isinstance(reasoning, str) and not any(part.type == "reasoning" for part in parts):
                parts.insert(0, TextPart(type="reasoning", text=reasoning))
        else:
            display = message.response_metadata.get("user_parts")
            parts = [TextPart.model_validate(part) if part["type"] == "text" else AttachmentPart.model_validate(part)
                     for part in display] if isinstance(display, list) else [TextPart(type="text", text=message_text(message.content))]

        for i, call in enumerate(getattr(message, "tool_calls", []) or []):
            step = ToolPart(
                id=call.get("id") or f"tool-{index}-{i}",
                name=call.get("name") or "tool",
                args=call.get("args") or {},
            )
            calls[step.id] = step
            parts.append(step)
        rows.append(ChatMessage(
            id=chat_message_id(message, index),
            role="user" if message.type == "human" else "assistant",
            content="".join(part.text for part in parts if part.type == "text") if message.type == "human" else message_text(message.content),
            parts=parts,
            provider_id=message.response_metadata.get("provider_id"),
            model=message.response_metadata.get("model"),
        ))
    return rows
