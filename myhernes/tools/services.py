"""Use configured service connections from an approved chat tool call."""

from http.client import HTTPSConnection, HTTPException
import json
from myhernes.config import config, option
import re
from typing import Any, Literal

import httpx
from langchain_core.tools import ToolException
from pydantic import BaseModel, ConfigDict, Field

from myhernes.tools.utils.approved import ApprovedTool
from myhernes.tools.utils.registry import registry
from myhernes.tools.utils.shell import truncate


def _request(url, authorization=None, *, method="GET", params=None, body=None, timeout=15):
    data = bytearray()
    try:
        with httpx.Client(timeout=timeout, follow_redirects=False, trust_env=False) as client:
            headers = {"Authorization": authorization} if authorization else {}
            with client.stream(method, url, headers=headers, params=params, json=body) as response:
                if not response.is_success:
                    raise ToolException(f"The service returned HTTP {response.status_code}.")
                for chunk in response.iter_bytes():
                    data.extend(chunk)
                    if len(data) > 2 * 1024 * 1024:
                        raise ToolException("The service response exceeds the size limit.")
        return json.loads(data) if data else None
    except (httpx.HTTPError, httpx.InvalidURL, ValueError):
        raise ToolException("The configured service could not be reached or returned invalid data.") from None


class ServiceInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class EntityFilter(ServiceInput):
    domain: str = Field(default="", pattern=r"^[a-z0-9_]{0,60}$", description="Optional entity domain, such as light.")


class EntityInput(ServiceInput):
    entity_id: str = Field(pattern=r"^[a-z0-9_]+\.[a-z0-9_]+$", max_length=128)


class CallServiceInput(ServiceInput):
    domain: str = Field(pattern=r"^[a-z0-9_]+$", max_length=60)
    service: str = Field(pattern=r"^[a-z0-9_]+$", max_length=60)
    data: dict[str, Any] = Field(default_factory=dict, description="Service parameters, including any target entity_id.")


class HomeAssistantTool(ApprovedTool):
    operation: Literal["list_entities", "get_state", "list_services", "call_service"]

    def run_approved(self, **args) -> str:
        base = option("MYHERNES_HASS_URL", "").strip().rstrip("/")
        token = option("MYHERNES_HASS_TOKEN", "").strip()
        if not base or not token:
            raise ToolException("Configure the Home Assistant URL and token in MyHernes.")
        endpoint = f"{base}/api"
        auth = "Bearer " + token
        if self.operation == "list_entities":
            entities = _request(f"{endpoint}/states", auth)
            prefix = args.get("domain", "")
            data = [{"entity_id": item["entity_id"], "state": item["state"]} for item in entities
                    if not prefix or item.get("entity_id", "").startswith(prefix + ".")][:100]
        elif self.operation == "get_state":
            data = _request(f"{endpoint}/states/{args['entity_id']}", auth)
        elif self.operation == "list_services":
            domains = _request(f"{endpoint}/services", auth)
            prefix = args.get("domain", "")
            data = {item["domain"]: item["services"] if prefix else sorted(item["services"])
                    for item in domains if not prefix or item["domain"] == prefix}
        else:
            data = _request(f"{endpoint}/services/{args['domain']}/{args['service']}", auth,
                            method="POST", body=args.get("data", {}))
        return truncate(json.dumps(data, ensure_ascii=False), 10000)


class DiscordInput(ServiceInput):
    action: Literal["read", "send", "react"]
    channel_id: str = Field(pattern=r"^\d{15,22}$", description="Discord channel ID.")
    content: str = Field(default="", max_length=2000, description="Message text for send.")
    limit: int = Field(default=10, ge=1, le=25)
    message_id: str = Field(default="", pattern=r"^(?:\d{15,22})?$", description="Message ID for a reaction.")
    emoji: str = Field(default="", max_length=64, description="Unicode emoji or name:id for a custom reaction.")


class DiscordTool(ApprovedTool):
    name: str = "discord"
    description: str = "Read recent messages, send a message, or react in a channel accessible to the configured Discord bot."
    args_schema: type[BaseModel] = DiscordInput

    def run_approved(self, action, channel_id, content="", limit=10, message_id="", emoji="") -> str:
        from urllib.parse import quote

        token = option("MYHERNES_DISCORD_BOT_TOKEN", "").strip()
        if not token:
            raise ToolException("Configure the Discord bot token in MyHernes.")
        url = f"https://discord.com/api/v10/channels/{channel_id}/messages"
        auth = "Bot " + token
        if action == "send":
            if not content.strip():
                raise ToolException("Provide a message to send.")
            message = _request(url, auth, method="POST", body={"content": content, "allowed_mentions": {"parse": []}})
            return json.dumps({"sent": True, "message_id": message["id"]})
        if action == "react":
            if not message_id or not emoji:
                raise ToolException("Provide the message ID and emoji.")
            _request(f"{url}/{message_id}/reactions/{quote(emoji, safe='')}/@me", auth, method="PUT")
            return json.dumps({"reacted": True, "message_id": message_id})
        messages = _request(url, auth, params={"limit": limit})
        return truncate(json.dumps([{"id": item["id"], "author": item["author"]["username"],
                                     "content": item["content"]} for item in messages], ensure_ascii=False), 10000)


class SendMessageInput(ServiceInput):
    platform: Literal["discord", "telegram"]
    target: str = Field(pattern=r"^-?\d{1,22}$", description="Channel or chat ID.")
    message: str = Field(min_length=1, max_length=2000)


class SendMessageTool(ApprovedTool):
    name: str = "send_message"
    description: str = "Send an approved message using the configured Discord or Telegram bot."
    args_schema: type[BaseModel] = SendMessageInput

    def run_approved(self, platform, target, message) -> str:
        if platform == "discord":
            args = DiscordInput.model_validate({"action": "send", "channel_id": target, "content": message})
            return DiscordTool().run_approved(**args.model_dump())
        token = config.get("telegram", {}).get("token") or option("MYHERNES_TELEGRAM_BOT_TOKEN", "").strip()
        if not re.fullmatch(r"[0-9]+:[a-zA-Z0-9_-]+", token):
            raise ToolException("Configure the Telegram bot token in MyHernes.")
        # Telegram places the bot credential in the path. Use a client that
        # keeps request paths out of the application's HTTP logs.
        connection = HTTPSConnection("api.telegram.org", timeout=15)
        try:
            connection.request("POST", f"/bot{token}/sendMessage",
                               body=json.dumps({"chat_id": int(target), "text": message}),
                               headers={"Content-Type": "application/json"})
            response = connection.getresponse()
            if response.status != 200:
                raise ToolException(f"Telegram returned HTTP {response.status}.")
            payload = json.loads(response.read(128 * 1024))
        except (OSError, HTTPException, ValueError):
            raise ToolException("Telegram could not complete the request.") from None
        finally:
            connection.close()
        if not payload.get("ok"):
            raise ToolException("Telegram did not accept the message.")
        return json.dumps({"sent": True, "message_id": payload["result"]["message_id"]})


class ReactInput(ServiceInput):
    channel_id: str = Field(pattern=r"^\d{15,22}$")
    message_id: str = Field(pattern=r"^\d{15,22}$")
    emoji: str = Field(min_length=1, max_length=64)


class ReactTool(ApprovedTool):
    name: str = "react_to_message"
    description: str = "Add an approved reaction to a Discord message through the configured bot."
    args_schema: type[BaseModel] = ReactInput

    def run_approved(self, **args) -> str:
        return DiscordTool().run_approved(action="react", **args)


class GuildInput(ServiceInput):
    guild_id: str = Field(pattern=r"^\d{15,22}$")
    action: Literal["list_roles", "list_channels"]


class DiscordAdminTool(ApprovedTool):
    name: str = "discord_admin"
    description: str = "Inspect the roles or channels of a Discord server accessible to the configured bot."
    args_schema: type[BaseModel] = GuildInput

    def run_approved(self, guild_id, action) -> str:
        token = option("MYHERNES_DISCORD_BOT_TOKEN", "").strip()
        if not token:
            raise ToolException("Configure the Discord bot token in MyHernes.")
        resource = "roles" if action == "list_roles" else "channels"
        items = _request(f"https://discord.com/api/v10/guilds/{guild_id}/{resource}", "Bot " + token)
        return truncate(json.dumps([{"id": i["id"], "name": i["name"]} for i in items], ensure_ascii=False), 10000)


class XSearchInput(ServiceInput):
    query: str = Field(min_length=1, max_length=2000, description="Question about public X posts.")


class XSearchTool(ApprovedTool):
    name: str = "x_search"
    description: str = "Find and summarize public posts on X using the configured xAI API key."
    args_schema: type[BaseModel] = XSearchInput
    approval_timeout: int = 55

    def run_approved(self, query) -> str:
        key = option("XAI_API_KEY", "").strip()
        if not key:
            raise ToolException("Configure XAI_API_KEY to search X.")
        data = _request("https://api.x.ai/v1/responses", "Bearer " + key, method="POST", timeout=55,
                        body={"model": "grok-4.7", "input": query, "tools": [{"type": "x_search"}], "store": False})
        blocks = [block for item in data.get("output", []) if item.get("type") == "message"
                  for block in item.get("content", []) if block.get("type") == "output_text"]
        text = "\n".join(block["text"] for block in blocks)
        urls = list(dict.fromkeys(annotation["url"] for block in blocks for annotation in block.get("annotations", [])
                                  if isinstance(annotation.get("url"), str)))
        return truncate(json.dumps({"text": text, "sources": urls}, ensure_ascii=False), 10000)


class FeishuDocumentInput(ServiceInput):
    doc_token: str = Field(pattern=r"^[A-Za-z0-9_-]{1,128}$", description="Document token from its URL.")


class FeishuFileInput(ServiceInput):
    file_token: str = Field(pattern=r"^[A-Za-z0-9_-]{1,128}$")
    file_type: Literal["docx", "doc", "sheet", "bitable", "file", "slides"] = "docx"


class FeishuListInput(FeishuFileInput):
    page_size: int = Field(default=20, ge=1, le=50)
    page_token: str = Field(default="", max_length=500)


class FeishuRepliesInput(FeishuListInput):
    comment_id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,128}$")


class FeishuCommentInput(FeishuFileInput):
    content: str = Field(min_length=1, max_length=2000)


class FeishuReplyInput(FeishuCommentInput):
    comment_id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,128}$")


class FeishuTool(ApprovedTool):
    operation: str

    def run_approved(self, **args) -> str:
        app_id, secret = option("MYHERNES_FEISHU_APP_ID"), option("MYHERNES_FEISHU_APP_SECRET")
        if not app_id or not secret:
            raise ToolException("Configure the Feishu app ID and secret in MyHernes.")
        base = "https://open.feishu.cn/open-apis"
        access = _request(f"{base}/auth/v3/tenant_access_token/internal", method="POST",
                          body={"app_id": app_id, "app_secret": secret})
        token = access.get("tenant_access_token")
        if not token:
            raise ToolException("Feishu could not authenticate the configured app.")
        auth = "Bearer " + token
        if self.operation == "doc_read":
            data = _request(f"{base}/docx/v1/documents/{args['doc_token']}/raw_content", auth)
        else:
            path = f"{base}/drive/v1/files/{args['file_token']}"
            params = {"file_type": args.get("file_type", "docx")}
            if self.operation in {"list_comments", "list_comment_replies"}:
                params["page_size"] = args.get("page_size", 20)
                if args.get("page_token"):
                    params["page_token"] = args["page_token"]
                suffix = f"/{args['comment_id']}/replies" if self.operation == "list_comment_replies" else ""
                data = _request(f"{path}/comments{suffix}", auth, params=params)
            elif self.operation == "reply_comment":
                data = _request(f"{path}/comments/{args['comment_id']}/replies", auth, method="POST", params=params,
                                body={"content": {"elements": [{"type": "text_run", "text_run": {"text": args['content']}}]}})
            else:
                data = _request(f"{path}/new_comments", auth, method="POST",
                                body={**params, "reply_elements": [{"type": "text", "text": args["content"]}]})
        if data.get("code") != 0:
            raise ToolException(f"Feishu returned error code {data.get('code', 'unknown')}.")
        return truncate(json.dumps(data.get("data"), ensure_ascii=False), 10000)


for operation, schema, description in (
    ("list_entities", EntityFilter, "List configured Home Assistant entities and their states."),
    ("get_state", EntityInput, "Read a Home Assistant entity's current state and attributes."),
    ("list_services", EntityFilter, "List available Home Assistant services, optionally with details for one domain."),
    ("call_service", CallServiceInput, "Call an approved Home Assistant service on the configured instance."),
):
    registry.register(HomeAssistantTool(name=f"ha_{operation}", operation=operation, args_schema=schema, description=description))

for tool in (DiscordTool(), DiscordAdminTool(), SendMessageTool(), ReactTool(), XSearchTool()):
    registry.register(tool)

for operation, schema, description in (
    ("doc_read", FeishuDocumentInput, "Read a Feishu document's text."),
    ("list_comments", FeishuListInput, "List comments on a document accessible to the configured Feishu app."),
    ("list_comment_replies", FeishuRepliesInput, "List replies in a Feishu comment thread."),
    ("reply_comment", FeishuReplyInput, "Add an approved reply to a Feishu comment."),
    ("add_comment", FeishuCommentInput, "Add an approved comment on a Feishu document."),
):
    name = "feishu_doc_read" if operation == "doc_read" else f"feishu_drive_{operation}"
    registry.register(FeishuTool(name=name, operation=operation, args_schema=schema, description=description))
