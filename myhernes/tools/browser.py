"""A separate Chromium browser context for each MyHernes conversation."""

import asyncio
import atexit
from base64 import b64encode
from collections import deque
from concurrent.futures import TimeoutError
from dataclasses import dataclass, field
import json
import sys
from threading import Event, Lock, Thread
from time import monotonic
from typing import Any, Literal
from urllib.parse import urlsplit

from langchain_core.tools import ToolException
from pydantic import BaseModel, ConfigDict, Field

from myhernes.tools.utils.approved import ApprovedTool
from myhernes.tools.utils.context import require_tool_context
from myhernes.tools.utils.registry import registry
from myhernes.tools.utils.shell import truncate


class BrowserInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NavigateInput(BrowserInput):
    url: str = Field(min_length=1, max_length=4096, description="HTTP or HTTPS address to open.")


class LocatorInput(BrowserInput):
    selector: str = Field(min_length=1, max_length=500, description="Playwright locator, such as role=button[name=Save], or a CSS selector.")


class TypeInput(LocatorInput):
    text: str = Field(max_length=10000, description="Text to enter in the selected field.")


class PressInput(BrowserInput):
    key: str = Field(min_length=1, max_length=60, description="Key or chord, for example Enter or Control+a.")


class ScrollInput(BrowserInput):
    pixels: int = Field(default=600, ge=-4000, le=4000, description="Vertical scroll distance. Use a negative value to scroll up.")


class DialogInput(BrowserInput):
    action: Literal["list", "accept_next", "dismiss_next"] = "list"
    text: str = Field(default="", max_length=2000, description="Value to enter when accepting the next prompt dialog.")


class DiagnosticsInput(BrowserInput):
    method: Literal["Performance.getMetrics", "Accessibility.getFullAXTree"]


@dataclass
class BrowserSession:
    context: Any
    page: Any
    used: float = field(default_factory=monotonic)
    console: deque = field(default_factory=lambda: deque(maxlen=30))
    dialogs: deque = field(default_factory=lambda: deque(maxlen=10))
    next_dialog: tuple[str, str] = ("dismiss_next", "")

    async def handle_dialog(self, dialog) -> None:
        action, text = self.next_dialog
        self.next_dialog = ("dismiss_next", "")
        self.dialogs.append({"type": dialog.type, "message": dialog.message[:500], "action": action})
        if action == "accept_next":
            await dialog.accept(text if dialog.type == "prompt" else None)
        else:
            await dialog.dismiss()


class BrowserRuntime:
    def __init__(self):
        self.loop = None
        self.thread = None
        self.guard = Lock()
        self.playwright = None
        self.browser = None
        self.sessions: dict[tuple[str, str], BrowserSession] = {}

    def _event_loop(self):
        with self.guard:
            if self.loop is None:
                ready = Event()

                def start():
                    self.loop = asyncio.ProactorEventLoop() if sys.platform == "win32" else asyncio.new_event_loop()
                    asyncio.set_event_loop(self.loop)
                    ready.set()
                    self.loop.run_forever()
                    self.loop.close()

                self.thread = Thread(target=start, daemon=True, name="myhernes-browser")
                self.thread.start()
                ready.wait()
            return self.loop

    async def _session(self, key: tuple[str, str], *, create: bool) -> BrowserSession:
        if self.browser is None or not self.browser.is_connected():
            if not create:
                raise ToolException("Open a page with browser_navigate first.")
            from playwright.async_api import async_playwright

            self.sessions.clear()
            if self.playwright is None:
                self.playwright = await async_playwright().start()
            self.browser = await self.playwright.chromium.launch(timeout=10000)
        for existing, item in list(self.sessions.items()):
            if monotonic() - item.used > 900:
                await self.sessions.pop(existing).context.close()
        session = self.sessions.get(key)
        if session is not None:
            session.used = monotonic()
            return session
        if not create:
            raise ToolException("Open a page with browser_navigate first.")
        if len(self.sessions) >= 8:
            oldest = min(self.sessions, key=lambda item: self.sessions[item].used)
            await self.sessions.pop(oldest).context.close()
        context = await self.browser.new_context(accept_downloads=False, service_workers="block")

        async def route_request(route):
            scheme = urlsplit(route.request.url).scheme
            if scheme in {"http", "https", "data", "blob"}:
                await route.continue_()
            else:
                await route.abort()

        await context.route("**/*", route_request)
        page = await context.new_page()
        page.set_default_timeout(8000)
        session = self.sessions[key] = BrowserSession(context, page)
        page.on("console", lambda msg: session.console.append(f"{msg.type}: {msg.text[:1000]}"))
        page.on("pageerror", lambda error: session.console.append(f"error: {str(error)[:1000]}"))
        page.on("dialog", session.handle_dialog)
        return session

    async def _perform(self, key, action, args):
        if action == "navigate":
            url = urlsplit(args["url"])
            if url.scheme not in {"http", "https"} or not url.hostname or url.username is not None:
                raise ToolException("Provide an HTTP(S) address without embedded credentials.")
        session = await self._session(key, create=action == "navigate")
        page = session.page
        match action:
            case "navigate":
                await page.goto(args["url"], timeout=15000, wait_until="domcontentloaded")
            case "snapshot":
                return truncate(await page.locator("body").aria_snapshot(), 10000)
            case "click":
                await page.locator(args["selector"]).click()
            case "type":
                await page.locator(args["selector"]).fill(args["text"])
            case "press":
                await page.keyboard.press(args["key"])
            case "scroll":
                await page.mouse.wheel(0, args["pixels"])
            case "back":
                await page.go_back(timeout=15000, wait_until="domcontentloaded")
            case "get_images":
                images = await page.locator("img").evaluate_all(
                    "items => items.slice(0, 30).map(img => ({url: (img.currentSrc || img.src).slice(0, 500), alt: img.alt.slice(0, 200)}))"
                )
                return truncate(json.dumps(images, ensure_ascii=False), 10000)
            case "vision":
                image = await page.screenshot(type="jpeg", quality=75, timeout=8000)
                return [{"type": "text", "text": f"Screenshot of {page.url}"},
                        {"type": "image", "mime_type": "image/jpeg", "base64": b64encode(image).decode("ascii")}]
            case "console":
                return truncate("\n".join(session.console), 10000) or "No console messages."
            case "dialog":
                if args["action"] == "list":
                    return json.dumps(list(session.dialogs), ensure_ascii=False)
                session.next_dialog = (args["action"], args["text"])
                return "Set the response for the next browser dialog."
            case "cdp":
                connection = await session.context.new_cdp_session(page)
                try:
                    method = args["method"]
                    if method == "Performance.getMetrics":
                        await connection.send("Performance.enable")
                    return truncate(json.dumps(await connection.send(method), ensure_ascii=False), 10000)
                finally:
                    await connection.detach()
        return f"Browser page: {page.url}"

    async def _serial_perform(self, key, action, args):
        if not hasattr(self, "action_lock"):
            self.action_lock = asyncio.Lock()
        async with self.action_lock:
            return await self._perform(key, action, args)

    def run(self, key, action, args):
        future = asyncio.run_coroutine_threadsafe(self._serial_perform(key, action, args), self._event_loop())
        try:
            return future.result(timeout=28)
        except TimeoutError:
            future.cancel()
            raise ToolException("The browser action timed out.") from None
        except ToolException:
            raise
        except Exception as exc:
            if "Executable doesn't exist" in str(exc) or isinstance(exc, ImportError):
                raise ToolException("Install the browser with python -m playwright install chromium.") from None
            raise ToolException("The browser could not complete this action. Check the page, URL, or selector.") from None

    def close(self):
        if self.loop is None or not self.loop.is_running():
            return

        async def stop():
            if self.browser is not None:
                await self.browser.close()
            if self.playwright is not None:
                await self.playwright.stop()

        try:
            asyncio.run_coroutine_threadsafe(stop(), self.loop).result(timeout=5)
        except Exception:
            pass
        self.loop.call_soon_threadsafe(self.loop.stop)


_browser = BrowserRuntime()
atexit.register(_browser.close)


class BrowserTool(ApprovedTool):
    action: str

    def run_approved(self, **args):
        context = require_tool_context()
        return _browser.run((context.agent_id, context.session_id), self.action, args)


for action, schema, description in (
    ("navigate", NavigateInput, "Open a web page in this chat's browser."),
    ("snapshot", BrowserInput, "Read the page accessibility tree, including headings, controls, and links."),
    ("click", LocatorInput, "Click a control on the current page."),
    ("type", TypeInput, "Fill a field on the current page."),
    ("press", PressInput, "Press a key on the current page."),
    ("scroll", ScrollInput, "Scroll the current page vertically."),
    ("back", BrowserInput, "Return to the previous browser page."),
    ("get_images", BrowserInput, "List image URLs and alt text from the current page."),
    ("vision", BrowserInput, "Capture a screenshot of the current page for a vision-capable model."),
    ("console", BrowserInput, "Read recent browser console messages and page errors."),
    ("dialog", DialogInput, "Read recent JavaScript dialogs or set how to handle the next one."),
    ("cdp", DiagnosticsInput, "Read Chromium performance metrics or browser accessibility diagnostics."),
):
    registry.register(BrowserTool(name=f"browser_{action}", action=action, args_schema=schema, description=description))
