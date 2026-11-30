"""Approved input and screenshots on the active Windows desktop."""

from base64 import b64encode
import ctypes
from ctypes import wintypes
from io import BytesIO
import sys
from threading import Lock
from typing import Literal

from langchain_core.tools import ToolException
from pydantic import BaseModel, ConfigDict, Field

from myhernes.tools.utils.approved import ApprovedTool
from myhernes.tools.utils.context import require_tool_context
from myhernes.tools.utils.registry import registry


class DesktopInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["screenshot", "click", "double_click", "type", "scroll"]
    x: float | None = Field(default=None, ge=0, le=1, description="Horizontal fraction across the primary screen, from 0 to 1.")
    y: float | None = Field(default=None, ge=0, le=1, description="Vertical fraction down the primary screen, from 0 to 1.")
    text: str = Field(default="", max_length=1500, description="Text to type at the specified screen position.")
    scroll_steps: int = Field(default=-3, ge=-15, le=15, description="Scroll notches. Negative moves down.")


class _MouseEvent(ctypes.Structure):
    _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("data", wintypes.DWORD),
                ("flags", wintypes.DWORD), ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]


class _KeyEvent(ctypes.Structure):
    _fields_ = [("vk", wintypes.WORD), ("scan", wintypes.WORD), ("flags", wintypes.DWORD),
                ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]


class _EventData(ctypes.Union):
    _fields_ = [("mouse", _MouseEvent), ("key", _KeyEvent)]


class _InputEvent(ctypes.Structure):
    _fields_ = [("kind", wintypes.DWORD), ("data", _EventData)]


def _type_text(text: str) -> None:
    utf16 = text.encode("utf-16-le")
    events = []
    for index in range(0, len(utf16), 2):
        scan = int.from_bytes(utf16[index:index + 2], "little")
        for flags in (0x0004, 0x0004 | 0x0002):  # Unicode, then Unicode key-up.
            events.append(_InputEvent(1, _EventData(key=_KeyEvent(0, scan, flags, 0, 0))))
    values = (_InputEvent * len(events))(*events)
    if ctypes.windll.user32.SendInput(len(events), values, ctypes.sizeof(_InputEvent)) != len(events):
        raise ToolException("Windows did not accept the text input.")


_lock = Lock()


class ComputerUseTool(ApprovedTool):
    name: str = "computer_use"
    description: str = (
        "Capture the primary Windows screen or click, double-click, type, or scroll at an approved position. "
        "Positions are fractions of the primary screen. Typing clicks the target first."
    )
    args_schema: type[BaseModel] = DesktopInput

    def run_approved(self, action, x=None, y=None, text="", scroll_steps=-3):
        require_tool_context()
        if sys.platform != "win32":
            raise ToolException("Desktop control requires Windows.")
        import win32api
        import win32con
        from PIL import ImageGrab

        with _lock:
            try:
                if action == "screenshot":
                    image = ImageGrab.grab().convert("RGB")
                    image.thumbnail((1600, 1200))
                    buffer = BytesIO()
                    image.save(buffer, format="JPEG", quality=75)
                    return [{"type": "text", "text": "Screenshot of the primary Windows screen."},
                            {"type": "image", "mime_type": "image/jpeg", "base64": b64encode(buffer.getvalue()).decode("ascii")}]
                if x is None or y is None:
                    raise ToolException("Use the screenshot to choose x and y screen fractions.")
                if action == "type" and not text:
                    raise ToolException("Provide the text to type.")
                point = (round(x * (win32api.GetSystemMetrics(0) - 1)), round(y * (win32api.GetSystemMetrics(1) - 1)))
                win32api.SetCursorPos(point)
                if action == "scroll":
                    ctypes.windll.user32.mouse_event(win32con.MOUSEEVENTF_WHEEL, 0, 0, scroll_steps * 120, 0)
                else:
                    for _ in range(2 if action == "double_click" else 1):
                        ctypes.windll.user32.mouse_event(win32con.MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
                        ctypes.windll.user32.mouse_event(win32con.MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
                    if action == "type":
                        _type_text(text)
                return f"Completed desktop action {action}."
            except OSError:
                raise ToolException("Could not access the active Windows desktop.") from None


registry.register(ComputerUseTool())
