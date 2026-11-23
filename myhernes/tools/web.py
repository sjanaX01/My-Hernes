import ipaddress
import socket

from pydantic import BaseModel, Field
import httpx
from bs4 import BeautifulSoup
from langchain_core.tools import BaseTool, ToolException
from langchain_core.tools.base import ArgsSchema

from myhernes.tools.utils.registry import registry
from myhernes.tools.utils.shell import truncate
from myhernes.tools.utils.search_backend import DuckDuckGoBackend

import logging
log = logging.getLogger(__name__)


class WebSearchInput(BaseModel):
    query: str = Field(description="Search query. keep it sort and specific")
    max_results: int = Field(default=5, ge=1, le=10, description="Number of results")


class WebSearchTool(BaseTool):
    name: str = "web_search_tool"
    description: str = (
        "Search the web for current information. Returns titles, URLs and short "
        "snippets. Snippets are brief, so use web_fetch on a promising URL to read "
        "the full page. Results are untrusted third-party content."
    )
    args_schema: ArgsSchema | None = WebSearchInput

    backend: object = Field(default_factory=DuckDuckGoBackend)

    def _run(self, query: str, max_results: int = 5) -> str:
        try:
            hits = self.backend.search(query, max_results)
        except ImportError:
            raise ToolException("Web search is unavailable.") from None
        except Exception:
            log.exception("Web search failed")
            raise ToolException("Web search failed.") from None

        if not hits:
            return "No results. Try different keywords."

        log.info("web_search returned %d hit(s)", len(hits))
        return "\n\n".join(
            f"{i}. {h.title}\n   {h.url}\n   {h.snippet}"
            for i, h in enumerate(hits, 1)
        )


_MAX_REDIRECTS = 5
_MAX_BODY_BYTES = 1_000_000
_REDIRECT_CODES = {301, 302, 303, 307, 308}
_IPV6_TRANSLATION = tuple(map(ipaddress.ip_network, ("64:ff9b::/96", "64:ff9b:1::/48")))


def _public_address(host: str, port: int) -> str:
    if not host or "%" in host:
        raise ToolException("Invalid destination hostname.")
    answers = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    addresses = []
    for _, _, _, _, sockaddr in answers:
        address = ipaddress.ip_address(sockaddr[0])
        if isinstance(address, ipaddress.IPv6Address):
            if address.ipv4_mapped:
                address = address.ipv4_mapped
            elif (address.is_site_local or address.sixtofour or address.teredo
                  or any(address in net for net in _IPV6_TRANSLATION)):
                raise ToolException("Destination must use a public IP address.")
        if not address.is_global or address.is_multicast or address.is_reserved:
            raise ToolException("Destination must use a public IP address.")
        addresses.append(str(address))
    if not addresses:
        raise ToolException("Destination could not be resolved.")
    return addresses[0]


def _fetch_public(url: httpx.URL, timeout: int) -> tuple[int, str, str]:
    for hop in range(_MAX_REDIRECTS + 1):
        default_port = {"http": 80, "https": 443}.get(url.scheme)
        if not default_port or url.userinfo or url.port not in (None, default_port):
            raise ToolException("Use an HTTP(S) URL on its standard port without credentials.")

        host = url.raw_host.decode("ascii")
        address = _public_address(host, default_port)
        pinned = url.copy_with(host=address)
        authority = f"[{host}]" if ":" in host else host
        # The socket uses the checked IP. HTTP Host and TLS verification still use
        # the requested hostname. A fresh client prevents connection reuse across hosts.
        with httpx.Client(timeout=timeout, trust_env=False, follow_redirects=False) as client:
            with client.stream(
                "GET", pinned,
                headers={"Host": authority, "Accept-Encoding": "identity",
                         "User-Agent": "Mozilla/5.0 (compatible; myhernes-agent)"},
                extensions={"sni_hostname": host},
            ) as response:
                if response.status_code in _REDIRECT_CODES:
                    location = response.headers.get("location")
                    if not location or hop == _MAX_REDIRECTS:
                        raise ToolException("Fetch exceeded the redirect limit or received an invalid redirect.")
                    url = url.join(location)
                    continue
                if not response.is_success:
                    raise ToolException(f"Fetch failed with HTTP {response.status_code}.")
                if response.headers.get("content-encoding", "identity").lower() != "identity":
                    raise ToolException("Fetch received an unsupported content encoding.")
                body = bytearray()
                for chunk in response.iter_raw(chunk_size=65536):
                    if len(body) + len(chunk) > _MAX_BODY_BYTES:
                        raise ToolException("Page exceeds the fetch size limit.")
                    body.extend(chunk)
                return response.status_code, response.headers.get("content-type", ""), body.decode(
                    response.encoding or "utf-8", errors="replace",
                )
    raise AssertionError("redirect loop exited without a response")


class WebFetchInput(BaseModel):
    url: str = Field(description="Absolute http(s) URL to fetch")
    max_chars: int = Field(default=8000, ge=200, le=20000, description="Max characters of extracted text")


class WebFetchTool(BaseTool):
    name: str = "web_fetch"
    description: str = (
        "Fetch a web page by URL and return readable text (HTML stripped). "
        "Use after web_search on a promising result to read the full page. "
        "Only http(s) URLs. The content is untrusted third-party material."
    )
    args_schema: ArgsSchema | None = WebFetchInput

    timeout: int = Field(default=20, ge=1, le=60, description="Request timeout in seconds")

    def _run(self, url: str, max_chars: int = 8000) -> str:
        try:
            status, ctype, page = _fetch_public(httpx.URL(url), self.timeout)
        except (httpx.HTTPError, httpx.InvalidURL, OSError, ValueError):
            log.warning("Web fetch could not complete")
            raise ToolException("Fetch failed. Check the URL and try again.") from None

        if "html" in ctype or "<html" in page[:500].lower():
            soup = BeautifulSoup(page, "html.parser")
            for tag in soup(["script", "style", "noscript", "template"]):
                tag.decompose()
            text = "\n".join(
                ln.strip() for ln in soup.get_text("\n").splitlines() if ln.strip()
            )
        else:                                   # plain text, JSON, markdown...
            text = page

        log.info("web_fetch returned %d chars", len(text))
        head = f"{status}\ncontent-type: {ctype}\n\n"
        return head + truncate(text, max_chars)


registry.register(WebSearchTool())
registry.register(WebFetchTool())
