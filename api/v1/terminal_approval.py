import asyncio
from contextlib import contextmanager
from dataclasses import dataclass, field
from ipaddress import ip_address
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from langchain_core.tools import ToolException
from pydantic import BaseModel, ConfigDict, Field, StrictBool


router = APIRouter()
APPROVAL_WAIT_SECONDS = 90


def local_client(request: Request) -> bool:
    try:
        return request.client is not None and ip_address(request.client.host).is_loopback
    except ValueError:
        return False


class TerminalPermission:
    """One decision, bound to the exact command in this turn."""

    def __init__(self):
        self.decision: tuple[str, str | None] | None = None
        self.response: str | None = None

    def take_response(self) -> str | None:
        answer, self.response = self.response, None
        return answer

    def __call__(self, command: str) -> bool:
        decision, self.decision = self.decision, None
        if decision is None or decision[0] != command:
            return False
        if decision[1] is not None:
            raise ToolException(decision[1])
        return True


@dataclass
class PendingApproval:
    session_id: str
    tool: str | None = None
    answer: bool | None = None
    response: str | None = None
    resolved: asyncio.Event = field(default_factory=asyncio.Event)

    async def denial(self) -> str | None:
        try:
            await asyncio.wait_for(self.resolved.wait(), APPROVAL_WAIT_SECONDS)
        except TimeoutError:
            if self.tool == "clarify":
                return "The clarification expired. Continue with the information available."
            return "Tool approval expired." if self.tool else "Terminal approval expired."
        if self.tool and self.answer is not True:
            return "The user declined this tool call. Do not retry it."
        return None if self.answer is True else "The user declined this terminal command. Do not retry it."


# Only the API event loop reads or writes pending requests.
_pending: dict[UUID, PendingApproval] = {}


@contextmanager
def request_approval(session_id: str, *, tool: str | None = None):
    approval_id = uuid4()
    pending = _pending[approval_id] = PendingApproval(session_id, tool=tool)
    try:
        yield approval_id, pending
    finally:
        _pending.pop(approval_id, None)


class ApprovalDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    approved: StrictBool
    response: str | None = Field(default=None, max_length=3000)


@router.post("/v1/sessions/{session_id}/terminal-approvals/{approval_id}", status_code=204)
async def answer_approval(session_id: UUID, approval_id: UUID, decision: ApprovalDecision, request: Request):
    if not local_client(request):
        raise HTTPException(403, "Open the local workspace to approve terminal commands.")
    pending = _pending.get(approval_id)
    if pending is None or pending.session_id != str(session_id):
        raise HTTPException(404, "This terminal approval is no longer pending.")
    if pending.answer is not None:
        raise HTTPException(409, "This terminal approval already has a decision.")
    if pending.tool == "clarify" and decision.approved:
        if not decision.response or not decision.response.strip():
            raise HTTPException(422, "Enter an answer to the question.")
        pending.response = decision.response.strip()
    elif decision.response is not None:
        raise HTTPException(422, "A text response is only accepted for a question.")
    pending.answer = decision.approved
    pending.resolved.set()
    return Response(status_code=204)
