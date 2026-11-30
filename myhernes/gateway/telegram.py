"""Owner-only Telegram connector for the local workspace."""
import asyncio
import getpass
import json
import logging
import re
from http.client import HTTPSConnection, HTTPException
from urllib.parse import quote

import httpx

from myhernes.config import config

log = logging.getLogger(__name__)


def telegram_call(token, method, payload):
    # The credential is in the path. Keep it out of HTTP client request logs.
    connection = HTTPSConnection("api.telegram.org", timeout=35)
    try:
        connection.request("POST", f"/bot{token}/{method}", json.dumps(payload).encode(),
                           {"Content-Type": "application/json"})
        response = connection.getresponse()
        data = json.loads(response.read())
        if response.status != 200 or not data.get("ok"):
            raise RuntimeError(f"Telegram returned HTTP {response.status}.")
        return data["result"]
    finally:
        connection.close()


async def reply(api, message, bot_id):
    text = message["text"].strip()
    command, *args = text.split()
    command = command.partition("@")[0].lower()
    registry = (await api.get("/v1/agent-registry")).raise_for_status().json()
    agent_id = quote(registry["default_agent_id"], safe="")
    session = (await api.put(f"/v1/agents/{agent_id}/primary-session")).raise_for_status().json()
    if command in {"/start", "/help", "/settings"}:
        return (f"Current model: {session['provider_id']} / {session['model']}\n"
                "/providers — connected providers\n/models PROVIDER — available models\n"
                "/model PROVIDER MODEL — switch this conversation's model")
    if command in {"/providers", "/models", "/model"}:
        catalog = (await api.get("/v1/providers")).raise_for_status().json()
        providers = {p["provider_id"]: p for p in catalog["providers"] if p["configured"]}
        if command == "/providers":
            return "\n".join(providers) or "Connect a provider in the web workspace first."
        if not args or args[0] not in providers:
            return "Choose a connected provider from /providers."
        models = [m["id"] for m in providers[args[0]]["models"]]
        if command == "/models":
            page = int(args[1]) if len(args) == 2 and args[1].isascii() and args[1].isdigit() and len(args[1]) < 8 else 1
            start = max(0, page - 1) * 20
            lines = models[start:start + 20]
            if start + 20 < len(models):
                lines.append(f"Next: /models {args[0]} {max(1, page) + 1}")
            return "\n".join(lines) or "No models on this page."
        if len(args) != 2 or args[1] not in models:
            return f"Choose a model from /models {args[0]}."
        (await api.patch(f"/v1/sessions/{session['session_id']}/model",
                         json={"provider_id": args[0], "model": args[1]})).raise_for_status()
        return f"Using {args[0]} / {args[1]}."
    if command.startswith("/"):
        return "Use /settings to see the available commands."
    response = await api.post("/v1/completion", json={
        "session_id": session["session_id"], "text": text,
        "id": f"telegram-{bot_id}-{message['chat']['id']}-{message['message_id']}",
    })
    return response.raise_for_status().json()["content"] or "Turn completed."


async def poll(app, workspace_token):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://localhost",
                                 headers={"Authorization": "Bearer " + workspace_token}) as api:
        while True:
            settings = config.get("telegram", {})
            if not settings.get("token") or not settings.get("owner_id"):
                await asyncio.sleep(3)
                continue
            token = settings["token"]
            try:
                updates = await asyncio.to_thread(telegram_call, token, "getUpdates", {
                    "offset": settings.get("offset", 0), "timeout": 20, "allowed_updates": ["message"],
                })
                for update in updates:
                    if config.get("telegram", {}) != settings:
                        break
                    message = update.get("message", {})
                    owner = settings["owner_id"]
                    chat = message.get("chat", {})
                    if (chat.get("type") == "private" and chat.get("id") == owner
                            and message.get("from", {}).get("id") == owner and message.get("text", "").strip()):
                        try:
                            answer = await reply(api, message, token.partition(":")[0])
                        except httpx.HTTPStatusError as exc:
                            answer = f"Workspace returned HTTP {exc.response.status_code}. Check your model in /settings."
                        # 2000 Unicode characters always fit Telegram's 4096 UTF-16 units.
                        for index in range(0, len(answer), 2000):
                            if config.get("telegram", {}) != settings:
                                break
                            await asyncio.to_thread(telegram_call, token, "sendMessage",
                                                    {"chat_id": owner, "text": answer[index:index + 2000]})
                    with config.lock():
                        current = config.get("telegram", {})
                        if current.get("token") != token or current.get("owner_id") != owner:
                            break
                        current["offset"] = update["update_id"] + 1
                        config.set("telegram", current)
                        settings = current
            except (OSError, HTTPException, RuntimeError, ValueError, httpx.HTTPError):
                log.warning("Telegram polling or delivery failed. Retrying in five seconds.")
                await asyncio.sleep(5)


def configure(token, owner):
    if not re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+", token):
        raise ValueError("Invalid Telegram bot token format.")
    if owner < 1:
        raise ValueError("Enter a positive numeric user ID.")
    try:
        bot = telegram_call(token, "getMe", {})
        webhook = telegram_call(token, "getWebhookInfo", {})
    except (OSError, HTTPException, RuntimeError, ValueError):
        raise ValueError("Telegram could not verify this bot token.") from None
    if webhook.get("url"):
        raise ValueError("This bot already has a webhook. Connect a bot available for polling.")
    with config.lock():
        previous = config.get("telegram", {})
        offset = previous.get("offset", 0) if previous.get("token") == token else 0
        config.set("telegram", {"token": token, "owner_id": owner, "offset": offset, "username": bot["username"]})
    return bot["username"]


def setup():
    token = getpass.getpass("Telegram bot token from BotFather: ").strip()
    try:
        owner = int(input("Your numeric Telegram user ID: "))
        username = configure(token, owner)
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
    print(f"Saved @{username}. Send /settings in a private chat while the API is running.")


if __name__ == "__main__":
    setup()
