import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from fastapi import HTTPException, Request

from api.v1 import terminal_approval
from myhernes.tools.terminal import TerminalTool
from myhernes.tools.utils.context import AgentWorkspace, ToolContext, tool_context
from myhernes.tools.utils.registry import ToolRegistry
from myhernes.tools.utils.shell import ShellResult


class TerminalApprovalTests(unittest.IsolatedAsyncioTestCase):
    async def test_pending_decision_requires_local_client_and_matching_session(self):
        session = uuid4()
        answer = terminal_approval.ApprovalDecision(approved=True)
        local = Request({"type": "http", "client": ("127.0.0.1", 54321)})
        remote = Request({"type": "http", "client": ("192.0.2.1", 54321)})
        with terminal_approval.request_approval(str(session)) as (approval_id, pending):
            for client, session_id, status in [(remote, session, 403), (local, uuid4(), 404)]:
                with self.assertRaises(HTTPException) as rejected:
                    await terminal_approval.answer_approval(session_id, approval_id, answer, client)
                self.assertEqual(rejected.exception.status_code, status)
            response = await terminal_approval.answer_approval(session, approval_id, answer, local)
            self.assertEqual(response.status_code, 204)
            self.assertIsNone(await pending.denial())
            with self.assertRaises(HTTPException) as duplicate:
                await terminal_approval.answer_approval(session, approval_id, answer, local)
            self.assertEqual(duplicate.exception.status_code, 409)
        with self.assertRaises(HTTPException) as expired:
            await terminal_approval.answer_approval(session, approval_id, answer, local)
        self.assertEqual(expired.exception.status_code, 404)

    async def test_pending_approval_expires(self):
        with terminal_approval.request_approval(str(uuid4())) as (_, pending):
            with patch.object(terminal_approval, "APPROVAL_WAIT_SECONDS", 0):
                self.assertEqual(await pending.denial(), "Terminal approval expired.")

    def test_shell_runs_only_once_with_the_exact_approved_command(self):
        gate = terminal_approval.TerminalPermission()
        shell = Mock()
        shell.run.return_value = ShellResult("hello", 0, "project")
        tools = ToolRegistry([TerminalTool(shell=shell, workspace_approver=gate)])
        context = ToolContext("agent", "chat", Mock(), "low", workspace=AgentWorkspace("agent"))

        def run(command):
            return tools.execute({"name": "terminal", "id": "tool", "args": {"command": command}})

        with tool_context(context):
            self.assertEqual(run("echo hello").status, "error")
            gate.decision = ("echo hello", None)
            self.assertEqual(run("echo something else").status, "error")
            self.assertEqual(run("echo hello").status, "error")
            shell.run.assert_not_called()
            gate.decision = ("echo hello", None)
            self.assertEqual(run("echo hello").status, "success")
            self.assertEqual(run("echo hello").status, "error")
            gate.decision = ("echo hello", "Approval declined.")
            self.assertEqual(run("echo hello").content, "Approval declined.")
        shell.run.assert_called_once_with("echo hello", timeout=30)
