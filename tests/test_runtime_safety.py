import os
import socket
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import httpx
from langchain_core.messages import AIMessageChunk

from myhernes.core.agent import AIAgent, CLIENT_ERROR_MESSAGE
from myhernes.tools import files, web
from myhernes.tools.terminal import TerminalTool
from myhernes.tools.utils.registry import ToolRegistry, registry, safe_default_registry
from myhernes.tools.utils.shell import ShellResult, _clean_env


def call(tools, name, **args):
    return tools.execute({"name": name, "args": args, "id": "test-call"})


def dns_answer(address):
    family = socket.AF_INET6 if ":" in address else socket.AF_INET
    return family, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", (address, 443)


class RuntimeSafetyTests(unittest.TestCase):
    def test_default_registry_only_exposes_allowlisted_tools(self):
        tools = safe_default_registry()
        self.assertEqual({tool.name for tool in tools.all()}, {
            "read_file", "list_dir", "search_files", "find_files", "web_search_tool", "web_fetch", "conversation_history",
        })
        with self.assertLogs(level="WARNING"):
            self.assertEqual(call(tools, "terminal", command="example").status, "error")

    def test_file_tools_protect_direct_and_discovered_paths(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "public.txt").write_text("sample public", encoding="utf-8")
            (root / ".ENV.local").write_text("sample private", encoding="utf-8")
            (root / "sessions").mkdir()
            (root / "sessions" / "history.txt").write_text("sample private", encoding="utf-8")
            os.link(root / ".ENV.local", root / "alias.txt")
            with patch.object(files, "_PROJECT_ROOT", root):
                for name, args in (
                    ("read_file", {"path": ".ENV.local"}),
                    ("read_file", {"path": "alias.txt"}),
                    ("read_file", {"path": "../outside.txt"}),
                    ("write_file", {"path": "sessions/history.txt", "content": "new"}),
                ):
                    with self.subTest(name=name, args=args):
                        self.assertEqual(call(registry, name, **args).status, "error")
                self.assertIn("sample public", call(registry, "read_file", path="public.txt").content)
                for name, args in (
                    ("list_dir", {}), ("find_files", {"pattern": "**/*"}),
                    ("search_files", {"pattern": "sample"}),
                ):
                    outcome = call(registry, name, **args)
                    self.assertEqual(outcome.status, "success")
                    self.assertIn("public.txt", outcome.content)
                    for hidden in (".ENV.local", "alias.txt", "sessions", "sample private"):
                        self.assertNotIn(hidden, outcome.content)
                self.assertEqual((root / "sessions" / "history.txt").read_text(), "sample private")

    def test_web_rejects_any_nonpublic_dns_answer_before_http(self):
        with patch.object(web.socket, "getaddrinfo", return_value=[
            dns_answer("8.8.8.8"), dns_answer("::ffff:127.0.0.1"),
        ]), patch.object(web.httpx, "Client") as client:
            result = call(registry, "web_fetch", url="https://example.com/")
        self.assertEqual(result.status, "error")
        client.assert_not_called()

    def test_fetch_pins_dns_address_and_rechecks_redirect(self):
        request_seen = []
        real_client = httpx.Client

        def respond(request):
            request_seen.append(request)
            return httpx.Response(302, headers={"location": "https://internal.example.test/"})

        def mocked_client(**options):
            self.assertFalse(options["trust_env"])
            self.assertFalse(options["follow_redirects"])
            return real_client(transport=httpx.MockTransport(respond), **options)

        with patch.object(web.socket, "getaddrinfo", side_effect=[
            [dns_answer("8.8.8.8")], [dns_answer("192.168.1.1")],
        ]) as resolver, patch.object(web.httpx, "Client", side_effect=mocked_client):
            result = call(registry, "web_fetch", url="https://example.com/page")
        self.assertEqual(result.status, "error")
        self.assertEqual(resolver.call_count, 2)
        self.assertEqual(len(request_seen), 1)
        self.assertEqual(request_seen[0].url.host, "8.8.8.8")
        self.assertEqual(request_seen[0].headers["host"], "example.com")
        self.assertEqual(request_seen[0].extensions["sni_hostname"], "example.com")

    def test_fetch_reads_public_text_with_mocked_transport(self):
        real_client = httpx.Client

        def mocked_client(**options):
            transport = httpx.MockTransport(lambda request: httpx.Response(
                200, headers={"content-type": "text/plain"}, stream=httpx.ByteStream(b"Sample page."),
            ))
            return real_client(transport=transport, **options)

        with patch.object(web.socket, "getaddrinfo", return_value=[
            dns_answer("2606:4700:4700::1111"),
        ]), patch.object(web.httpx, "Client", side_effect=mocked_client):
            result = call(registry, "web_fetch", url="https://example.com/")
        self.assertEqual(result.status, "success")
        self.assertIn("Sample page.", result.content)

    def test_shell_requires_approval_and_marks_failed_results(self):
        shell = Mock()
        with patch("sys.stdin.isatty", return_value=False):
            default = TerminalTool(shell=shell)
            self.assertEqual(call(ToolRegistry([default]), "terminal", command="example").status, "error")
        shell.run.assert_not_called()

        approved = TerminalTool(shell=shell, approver=lambda command: True)
        shell.run.return_value = ShellResult("example failure", 1, "project")
        self.assertEqual(call(ToolRegistry([approved]), "terminal", command="example").status, "error")
        shell.run.assert_called_once_with("example", timeout=30)
        with patch.dict(os.environ, {"EXAMPLE_PASSWORD": "placeholder", "EXAMPLE_API_KEY": "placeholder"}):
            env = _clean_env()
        self.assertNotIn("EXAMPLE_PASSWORD", env)
        self.assertNotIn("EXAMPLE_API_KEY", env)

    def test_runtime_error_event_hides_provider_details(self):
        session = Mock(name="session", messages=[], provider_id="test", model="test", agent_id=None,
                       compacted_through=0, context_summary="")
        session.name = "Test session"
        provider = Mock()
        provider.stream.side_effect = RuntimeError("private provider diagnostic")
        agent = AIAgent(provider, ToolRegistry())
        events = agent.call_evnets("Hi", session)
        self.assertEqual(next(events).type, "message_start")
        with self.assertLogs("myhernes.core.agent", level="ERROR"):
            self.assertEqual(next(events).data, {"message": CLIENT_ERROR_MESSAGE})
        with self.assertRaises(RuntimeError):
            next(events)
        self.assertEqual(session.messages, [])
        session.save_session.assert_not_called()

    def test_runtime_stops_at_round_limit(self):
        session = Mock(name="session", messages=[], provider_id="test", model="test", agent_id=None,
                       compacted_through=0, context_summary="")
        session.name = "Test session"
        provider = Mock()
        provider.stream.side_effect = lambda *args, **kwargs: iter([AIMessageChunk(
            content="", tool_calls=[{"name": "read_file", "args": {"path": "missing"}, "id": "call"}],
        )])
        agent = AIAgent(provider, safe_default_registry())
        with patch("myhernes.core.agent.MAX_STEPS", 2), self.assertLogs(level="WARNING"):
            events = list(agent.call_evnets("Hi", session))
        self.assertEqual(provider.stream.call_count, 2)
        self.assertEqual([event.type for event in events[-2:]], ["step_limit", "turn_complete"])
