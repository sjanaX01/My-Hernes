"""Schedule text jobs using the saved chat model while the local API runs."""

from contextlib import closing, contextmanager
from datetime import datetime, timezone
import json
import logging
import sqlite3
from threading import Event, Thread
from time import time
from typing import Literal
from uuid import uuid4

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import ToolException
from pydantic import BaseModel, ConfigDict, Field

from myhernes.providers.registry import get_provider
from myhernes.tools.utils.approved import ApprovedTool
from myhernes.tools.utils.context import require_tool_context, tool_data_root
from myhernes.tools.utils.registry import registry
from myhernes.utils.chat_schema import message_text


log = logging.getLogger(__name__)


@contextmanager
def _database():
    root = tool_data_root()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with closing(sqlite3.connect(root / "jobs.sqlite3")) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY, agent TEXT NOT NULL, name TEXT NOT NULL, prompt TEXT NOT NULL,
            provider TEXT NOT NULL, model TEXT NOT NULL, due REAL NOT NULL, interval INT,
            state TEXT NOT NULL, last_result TEXT
        )""")
        yield db


class ScheduleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["create", "list", "pause", "resume", "remove"]
    job_id: str = Field(default="", max_length=32)
    name: str = Field(default="", max_length=100)
    prompt: str = Field(default="", max_length=4000)
    run_at: str = Field(default="", max_length=40, description="First run, as an ISO 8601 time with a UTC offset.")
    interval_minutes: int | None = Field(default=None, ge=5, le=525600, description="Repeat interval. Omit for one run.")


class ScheduleTool(ApprovedTool):
    name: str = "cronjob"
    description: str = (
        "Schedule a text-only model job while the local app runs. Create with a name, prompt, and timezone-aware run_at. "
        "Set interval_minutes to repeat. List to retrieve status and latest result, or pause, resume, or remove by job ID."
    )
    args_schema: type[BaseModel] = ScheduleInput

    def run_approved(self, action, job_id="", name="", prompt="", run_at="", interval_minutes=None) -> str:
        context = require_tool_context()
        agent = context.agent_id
        with _database() as db:
            if action == "list":
                rows = db.execute("SELECT id, name, due, interval, state, last_result FROM jobs WHERE agent=? ORDER BY due LIMIT 20", (agent,))
                return json.dumps([{**dict(row), "due": datetime.fromtimestamp(row["due"], timezone.utc).isoformat()}
                                   for row in rows], ensure_ascii=False)
            if action == "create":
                try:
                    when = datetime.fromisoformat(run_at)
                    due = when.timestamp() if when.tzinfo is not None else 0
                except (ValueError, OverflowError):
                    due = 0
                if not name.strip() or not prompt.strip() or not due > time():
                    raise ToolException("Provide a name, prompt, and future run_at with a UTC offset.")
                if db.execute("SELECT count(*) FROM jobs WHERE agent=?", (agent,)).fetchone()[0] >= 20:
                    raise ToolException("This agent has 20 saved jobs. Remove a job before creating another.")
                job_id = uuid4().hex
                db.execute("INSERT INTO jobs VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL)",
                           (job_id, agent, name.strip(), prompt, context.provider.id, context.provider.model_id,
                            due, interval_minutes * 60 if interval_minutes else None))
            else:
                if action == "remove":
                    updated = db.execute("DELETE FROM jobs WHERE id=? AND agent=?", (job_id, agent))
                elif action == "pause":
                    updated = db.execute("UPDATE jobs SET state='paused' WHERE id=? AND agent=? AND state='active'", (job_id, agent))
                else:
                    updated = db.execute("UPDATE jobs SET state='active', due=max(due, ?) WHERE id=? AND agent=? AND state='paused'",
                                         (time(), job_id, agent))
                if not updated.rowcount:
                    raise ToolException("No job in this agent matches that ID and status.")
        return json.dumps({"action": action, "job_id": job_id})


def _run_due_job() -> None:
    if not (tool_data_root() / "jobs.sqlite3").is_file():
        return
    now = time()
    with _database() as db:
        db.execute("BEGIN IMMEDIATE")
        job = db.execute("SELECT * FROM jobs WHERE state='active' AND due<=? ORDER BY due LIMIT 1", (now,)).fetchone()
        if job is None:
            return
        interval = job["interval"]
        due = job["due"] + (int((now - job["due"]) // interval) + 1) * interval if interval else job["due"]
        db.execute("UPDATE jobs SET due=?, state=?, last_result=? WHERE id=?",
                   (due, "active" if interval else "finished", "Run started.", job["id"]))

    from main import read_agent_profile

    try:
        read_agent_profile(job["agent"])
    except KeyError:
        with _database() as db:
            db.execute("DELETE FROM jobs WHERE id=?", (job["id"],))
        return

    try:
        provider = get_provider(job["provider"], job["model"])
        reply = provider.invoke([SystemMessage(content="Complete the saved text task and return the result."),
                                 HumanMessage(content=job["prompt"])], tools=(), reasoning_effort="low")
        result = message_text(reply.content).strip()[:2000] or "The model returned no text."
    except Exception:
        result = "The configured model could not complete this job."
        log.warning("Scheduled job %s did not complete", job["id"])
    with _database() as db:
        db.execute("UPDATE jobs SET last_result=? WHERE id=?", (result, job["id"]))


def start_scheduler() -> Event:
    stop = Event()

    def run() -> None:
        while not stop.wait(5):
            try:
                _run_due_job()
            except (OSError, sqlite3.Error):
                log.warning("Could not read the scheduled jobs store", exc_info=True)

    Thread(target=run, name="myhernes-job-scheduler", daemon=True).start()
    return stop


registry.register(ScheduleTool())
