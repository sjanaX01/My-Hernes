import subprocess
from typing import List
from pydantic import BaseModel, Field
from langchain_core.tools import BaseTool
from langchain_core.tools.base import ArgsSchema

from myhernes.tools.utils.registry import registry
from myhernes.tools.files import _safe, _PROJECT_ROOT
from myhernes.tools.utils.shell import truncate

import logging
log = logging.getLogger(__name__)

_TIMEOUT = 30


def _git(args: List[str]) -> tuple[int, str]:
    """Run one git command in the project root; never raises on nonzero exit."""
    try:
        p = subprocess.run(
            ["git", *args], cwd=_PROJECT_ROOT, capture_output=True,
            text=True, timeout=_TIMEOUT,
        )
    except FileNotFoundError:
        return 127, "Error: git executable not found on PATH."
    except subprocess.TimeoutExpired:
        return -1, f"Error: git {' '.join(args[:1])} timed out after {_TIMEOUT}s."
    out = (p.stdout or "").rstrip("\n")
    err = (p.stderr or "").rstrip("\n")
    return p.returncode, truncate((out + ("\n" + err) if err and not out else out or err), 12000)


def _ensure_repo() -> str | None:
    rc, out = _git(["rev-parse", "--is-inside-work-tree"])
    if rc != 0 or out.strip() != "true":
        return f"Error: {_PROJECT_ROOT} is not inside a git repository.\n{out}"
    return None


class GitStatusInput(BaseModel):
    pass


class GitStatusTool(BaseTool):
    name: str = "git_status"
    description: str = (
        "Show the current git branch and the working tree status: modified, staged, "
        "untracked files. Read-only."
    )
    args_schema: ArgsSchema | None = GitStatusInput

    def _run(self) -> str:
        if err := _ensure_repo():
            return err
        rc, out = _git(["status"])
        log.info("git_status")
        return out


class GitDiffInput(BaseModel):
    path: str = Field(default="", description="Optional: restrict the diff to this file/dir, relative to project root")
    staged: bool = Field(default=False, description="Show staged (--cached) changes instead of unstaged ones")
    max_chars: int = Field(default=8000, ge=200, le=20000, description="Limit of diff text returned")


class GitDiffTool(BaseTool):
    name: str = "git_diff"
    description: str = (
        "Show unstaged (or, with staged=true, the staged/HEAD) git diff, optionally "
        "limited to one path. Read-only."
    )
    args_schema: ArgsSchema | None = GitDiffInput

    def _run(self, path: str = "", staged: bool = False, max_chars: int = 8000) -> str:
        if err := _ensure_repo():
            return err
        args = ["diff", "--no-color"]
        if staged:
            args.append("--cached")
        if path:
            try:
                _safe(path)
            except PermissionError as e:
                return f"Error: {e}"
            args.append("--")
            args.append(path)
        rc, out = _git(args)
        log.info("git_diff: %s", path or "(all)")
        if rc != 0:
            return f"Error: git diff failed.\n{out}"
        return truncate(out, max_chars) if out else "(no diff: nothing " + ("staged" if staged else "unstaged") + ")"


class GitLogInput(BaseModel):
    n: int = Field(default=10, ge=1, le=50, description="Number of commits to show")


class GitLogTool(BaseTool):
    name: str = "git_log"
    description: str = "Show recent commit history (hash, date, subject). Read-only."
    args_schema: ArgsSchema | None = GitLogInput

    def _run(self, n: int = 10) -> str:
        if err := _ensure_repo():
            return err
        rc, out = _git(["log", "--oneline", "--decorate", f"-n{int(n)}"])
        log.info("git_log: n=%d", n)
        return out


def _ask_commit(message: str) -> bool:
    try:
        return input(f"\n[git_commit] Proceed with commit: {message!r}? [y/N] ").strip().lower() == "y"
    except EOFError:
        return False


class GitCommitInput(BaseModel):
    message: str = Field(min_length=1, description="Commit message (used verbatim with git commit -m)")
    paths: List[str] = Field(default_factory=list, description="Files to stage (project-relative). Leave empty if changes are staged already")
    add_all: bool = Field(default=False, description="Stage all changes (git add -A) before committing")


class GitCommitTool(BaseTool):
    name: str = "git_commit"
    description: str = (
        "Stage (git add -A or explicit paths) and commit with a message. ALWAYS asks "
        "the user for confirmation first, even in auto mode. Never pushes. This note "
        "does not affect the tool call itself."
    )
    args_schema: ArgsSchema | None = GitCommitInput

    def _run(self, message: str, paths: List[str] = (), add_all: bool = False) -> str:
        if err := _ensure_repo():
            return err

        # show what will change, then ALWAYS confirm (ask mode, not st.approval)
        _, preview = _git(["status", "--short"])
        if not _ask_commit(message):
            log.info("git_commit: rejected by user")
            return "Commit was rejected by the user. Do not retry it; ask what to do instead."
        if add_all:
            rc, out = _git(["add", "-A"])
            if rc != 0:
                return f"Error: git add -A failed.\n{out}"
        for path in paths or []:
            try:
                _safe(path)
            except PermissionError as e:
                return f"Error: refusing to stage outside project root: {e}"
            rc, out = _git(["add", "--", path])
            if rc != 0:
                return f"Error: git add {path} failed.\n{out}"

        rc, out = _git(["commit", "-m", message])
        if rc != 0:
            return f"Error: commit failed.\n{out}"
        log.info("git_commit: %r", message[:80])
        return out + f"\n(pre-commit tree state was: {preview or '(clean)'})"
registry.register(GitStatusTool())
registry.register(GitDiffTool())
registry.register(GitLogTool())
registry.register(GitCommitTool())
