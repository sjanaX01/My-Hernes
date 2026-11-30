import fnmatch
import os
import re
import stat
from pathlib import Path
from pydantic import BaseModel, Field
from langchain_core.tools import BaseTool, ToolException
from langchain_core.tools.base import ArgsSchema

from myhernes.config import ROOT_DIR
from myhernes.tools.utils import registry
from myhernes.tools.utils.context import current_tool_context
from myhernes.tools.utils.shell import truncate

import logging
log = logging.getLogger(__name__)

_PROJECT_ROOT = ROOT_DIR.resolve()

# Directories and files never worth searching - dependencies, caches, state.
_SKIP_DIRS = {".git", ".venv", "venv", "node_modules", "__pycache__", ".next",
              ".freebuff", ".vscode", "log_dir", "sessions", ".agent", "dist", "build"}
_SKIP_FILES = {".env", "uv.lock", "bun.lock", "package-lock.json"}
_MAX_FILE_BYTES = 1_000_000


_SENSITIVE_NAMES = {
    ".agent", ".cloud-attachments", ".git", ".ssh", ".aws", ".gnupg",
    ".kube", ".config", ".docker", ".azure", ".gcloud", ".npmrc",
    ".pypirc", ".netrc", "_netrc", ".git-credentials", "credentials",
    "secrets", "config.json", "agent.json", "id_rsa", "id_ed25519", "id_ecdsa",
    "id_dsa", ".myhernes", "myhernes.config.json",
}
_SENSITIVE_SUFFIXES = (".pem", ".key", ".pfx", ".p12", ".kdbx", ".sqlite", ".sqlite3", ".db")


def _protected(part: str) -> bool:
    name = part.casefold()
    return (
        name in _SENSITIVE_NAMES or name in _SKIP_DIRS
        or name.startswith((".env", "credentials.", "secrets.", "client_secret", "application_default_credentials."))
        or name.endswith(_SENSITIVE_SUFFIXES)
    )


def _workspace_target(path_str: str) -> tuple[Path, Path]:
    path = Path(path_str)
    context = current_tool_context()
    workspace = context.workspace if context else None
    if workspace is None:
        return _PROJECT_ROOT, path
    shared = not path.anchor and path.parts[:1] == ("@shared",)
    return workspace.root(shared=shared), Path(*path.parts[1:]) if shared else path


def _safe(path_str: str | Path, *, state_file: bool = False, root: Path | None = None) -> Path:
    """Confine access to the active workspace and refuse linked or protected entries."""
    if root is None:
        root, path = _workspace_target(str(path_str))
    else:
        path = Path(path_str)
    if not path.is_absolute():
        if path.anchor:
            raise PermissionError("Path is outside the workspace.")
        path = root / path
    try:
        parts = path.relative_to(root).parts
    except ValueError:
        raise PermissionError("Path is outside the workspace.") from None

    current = root
    for index, part in enumerate(parts):
        allowed_state = state_file and index == 0 and part == ".agent"
        if (
            part == ".." or ":" in part or part.rstrip(" .") != part
            or (os.name == "nt" and (Path(part).is_reserved() or "~" in part))
            or (_protected(part) and not allowed_state)
        ):
            raise PermissionError("Path is restricted.")
        current /= part
        try:
            info = current.lstat()
        except FileNotFoundError:
            continue
        if (
            stat.S_ISLNK(info.st_mode)
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode))
            or (stat.S_ISREG(info.st_mode) and info.st_nlink > 1)
        ):
            raise PermissionError("Linked or special paths are restricted.")
    return current


def _iter_workspace_files(start: Path, root: Path, *, include_dirs: bool = False):
    for dirpath, dirnames, filenames in os.walk(start):
        directory = Path(dirpath)
        dirnames[:] = [d for d in dirnames if _visible(directory / d, root)]
        if include_dirs:
            yield from (directory / name for name in dirnames)
        for name in filenames:
            path = directory / name
            if name.casefold() not in _SKIP_FILES and _visible(path, root):
                yield path


def _matches_glob(parts: tuple[str, ...], pattern: tuple[str, ...]) -> bool:
    if not pattern:
        return not parts
    if pattern[0] == "**":
        return any(_matches_glob(parts[index:], pattern[1:]) for index in range(len(parts) + 1))
    return bool(parts and fnmatch.fnmatch(parts[0], pattern[0])
                and _matches_glob(parts[1:], pattern[1:]))


def _visible(path: Path, root: Path) -> bool:
    try:
        _safe(path, root=root)
        return True
    except OSError:
        return False


def _display_path(path: Path, root: Path) -> Path:
    relative = path.relative_to(root)
    context = current_tool_context()
    if context and context.workspace and root.name == "shared":
        return Path("@shared") / relative
    return relative


def _bounded_text(path: Path) -> str:
    with path.open("rb") as stream:
        data = stream.read(_MAX_FILE_BYTES + 1)
    if len(data) > _MAX_FILE_BYTES:
        raise ToolException("File exceeds the size limit.")
    return data.decode("utf-8", errors="replace")


class ReadFileInput(BaseModel):
    path: str = Field(description="File path, relative to the workspace root")
    offset: int = Field(default=1, ge=1, description="1-based line number to start from")
    limit: int = Field(default=2000, ge=1, le=5000, description="Max lines to read")


class ReadFileTool(BaseTool):
    name: str = "read_file"
    description: str = (
        "Read a text file inside the workspace. Returns numbered lines. "
        "Start with a small limit; raise offset to page through a big file."
    )
    args_schema: ArgsSchema | None = ReadFileInput

    def _run(self, path: str, offset: int = 1, limit: int = 2000) -> str:
        try:
            p = _safe(path)
        except PermissionError:
            raise ToolException("Path is restricted or inaccessible.") from None
        if p.is_dir():
            raise ToolException("Path is a directory. Use list_dir.")
        try:
            lines = _bounded_text(p).splitlines()
        except FileNotFoundError:
            raise ToolException(f"Error: not found: {path}")
        except IsADirectoryError:
            raise ToolException(f"Error: {path} is a directory; use list_dir.")

        window = lines[offset - 1: offset - 1 + limit]
        if not window:
            return f"[no lines in {path} for offset={offset} limit={limit}; file has {len(lines)} lines]"
        numbered = (f"{i}\t{ln}" for i, ln in enumerate(window, offset))
        end = min(offset - 1 + limit, len(lines))
        more = f"\n...[{len(lines) - end} more lines]" if end < len(lines) else ""
        return truncate("\n".join(numbered) + more, 12000)


class ListDirInput(BaseModel):
    path: str = Field(default=".", description="Directory path, relative to the workspace root")


class ListDirTool(BaseTool):
    name: str = "list_dir"
    description: str = "List the files and subdirectories of a directory inside the workspace."
    args_schema: ArgsSchema | None = ListDirInput

    def _run(self, path: str = ".") -> str:
        try:
            root, target = _workspace_target(path)
            p = _safe(target, root=root)
        except PermissionError:
            raise ToolException("Path is restricted or inaccessible.") from None
        if not p.is_dir():
            raise ToolException(f"Error: not a directory: {path}")
        try:
            entries = sorted((entry for entry in p.iterdir() if _visible(entry, root)), key=lambda e: (not e.is_dir(), e.name.lower()))
        except PermissionError:
            raise ToolException("Path is restricted or inaccessible.") from None
        out = []
        for e in entries:
            if e.is_dir():
                out.append(f"{e.name}/")
            else:
                try:
                    out.append(f"{e.name}  ({e.stat().st_size:,} B)")
                except OSError:
                    out.append(e.name)
        log.info("list_dir: %s -> %d entries", path, len(out))
        return truncate("\n".join(out) or "(empty directory)", 4000)


class WriteFileInput(BaseModel):
    path: str = Field(description="File path, relative to the workspace root")
    content: str = Field(description="Full file content to write (overwrites if the file exists)")


class WriteFileTool(BaseTool):
    name: str = "write_file"
    description: str = (
        "Create or overwrite a text file inside the workspace with the given content. "
        "Parent directories are created as needed. For editing existing files, prefer "
        "edit_file with an exact match."
    )
    args_schema: ArgsSchema | None = WriteFileInput

    def _run(self, path: str, content: str) -> str:
        try:
            p = _safe(path)
        except PermissionError:
            raise ToolException("Path is restricted or inaccessible.") from None
        if len(content) > 200_000:
            raise ToolException(f"Error: content too large ({len(content)} chars, max 200000).")
        existed = p.exists()
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")
        log.info("write_file: %s (%s, %d chars)", path, "overwritten" if existed else "created", len(content))
        return f"wrote {len(content):,} chars to {path} ({'overwritten' if existed else 'created'})"


class EditFileInput(BaseModel):
    path: str = Field(description="File path, relative to the workspace root")
    old_string: str = Field(description="Exact text to replace, including whitespace. Must match the file exactly.")
    new_string: str = Field(description="Replacement text")
    allow_multiple: bool = Field(default=False, description="Replace every occurrence instead of erroring when the text is not unique")


class EditFileTool(BaseTool):
    name: str = "edit_file"
    description: str = (
        "Edit an existing workspace file by replacing exact text, without rewriting the "
        "whole file. old_string must match the file character-for-character; include "
        "enough surrounding lines to make it unique. Fails loudly on 0 matches or "
        "ambiguous matches. Prefer this over write_file for small changes."
    )
    args_schema: ArgsSchema | None = EditFileInput

    def _run(self, path: str, old_string: str, new_string: str, allow_multiple: bool = False) -> str:
        try:
            p = _safe(path)
        except PermissionError:
            raise ToolException("Path is restricted or inaccessible.") from None

        if not old_string:
            raise ToolException("Error: old_string must be non-empty (use write_file to create a new file).")
        if old_string == new_string:
            raise ToolException("Error: old_string and new_string are identical; nothing to change.")

        if p.is_dir():
            raise ToolException("Path is a directory.")
        try:
            text = _bounded_text(p)
        except FileNotFoundError:
            raise ToolException(f"Error: not found: {path} (create it with write_file)")
        except IsADirectoryError:
            raise ToolException(f"Error: {path} is a directory.")

        count = text.count(old_string)
        if count == 0:
            # help the model debug why the match failed
            raise ToolException(
                f"Error: old_string not found in {path}. The match is exact, so check "
                "whitespace, line endings and exact wording."
            )
        if count > 1 and not allow_multiple:
            raise ToolException(f"Error: old_string found {count} times in {path}; it must be unique. "
                    f"Add surrounding context to the match, or set allow_multiple=true "
                    f"if you really want all {count} replaced.")

        new_text = text.replace(old_string, new_string)   # preserves everything else, incl. line endings

        log.info("edit_file: %s (%d occurrence(s))", path, count)
        p.write_text(new_text, encoding="utf-8")
        note = "all occurrences" if count > 1 else "1 occurrence"
        return f"Edited {path}: replaced {note} ({len(old_string)} -> {len(new_string)} chars). Edit was exact-match based; verify with read_file if unsure."


class SearchFilesInput(BaseModel):
    pattern: str = Field(description="Regular expression (Rust/PCRE style) to find in file contents")
    path: str = Field(default=".", description="Directory or file to search, relative to the workspace root")
    glob: str = Field(default="", description="Only search files whose path matches this pattern, e.g. '*.py'")
    max_results: int = Field(default=30, ge=1, le=200, description="Max matches to return")


class SearchFilesTool(BaseTool):
    name: str = "search_files"
    description: str = (
        "Search file contents in the workspace with a regex and get back matches as "
        "file:line: text. Skips dependencies (node_modules, .venv) and caches. Use "
        "before editing to locate code. Untrusted third-party content."
    )
    args_schema: ArgsSchema | None = SearchFilesInput

    def _run(self, pattern: str, path: str = ".", glob: str = "", max_results: int = 30) -> str:
        try:
            rx = re.compile(pattern)
        except re.error as e:
            raise ToolException(f"Error: invalid regex: {e}")

        try:
            root, target = _workspace_target(path)
            scope = _safe(target, root=root)
        except PermissionError:
            raise ToolException("Path is restricted or inaccessible.") from None
        if scope.is_file():
            candidates = [scope]
        elif scope.is_dir():
            candidates = _iter_workspace_files(scope, root)
        else:
            raise ToolException(f"Error: not found: {path}")

        matches: list[str] = []
        truncated = False
        for fp in candidates:
            if glob and not fnmatch.fnmatch(str(fp.relative_to(root)), glob):
                continue
            try:
                if _safe(fp, root=root).stat().st_size > _MAX_FILE_BYTES:
                    continue
                text = _bounded_text(fp)
            except (OSError, ToolException):
                continue
            if "\0" in text:            # binary
                continue
            rel = _display_path(fp, root)
            for lineno, line in enumerate(text.splitlines(), 1):
                if rx.search(line):
                    if len(matches) >= max_results:
                        truncated = True
                        break
                    matches.append(f"{rel}:{lineno}: {line.strip()[:160]}")
            if truncated:
                break

        more = "\n...[more matches exist; raise max_results or narrow the pattern]" if truncated else ""
        log.info("search_files: %r in %s -> %d match(es)%s", pattern, path, len(matches), " (truncated)" if truncated else "")
        if not matches:
            return "(no matches)" if not truncated else "...[more matches exist; narrow the pattern]"
        return truncate("\n".join(matches), 20000) + more


class FindFilesInput(BaseModel):
    pattern: str = Field(description="Glob pattern relative to the workspace root, e.g. 'myhernes/**/*.py' or '**/*.tsx'")
    max_results: int = Field(default=50, ge=1, le=500, description="Max paths to return")


class FindFilesTool(BaseTool):
    name: str = "find_files"
    description: str = (
        "Find files in the workspace by glob pattern (like 'find -name' or VS Code Explorer). "
        "Sorted by most recently modified. e.g. 'myhernes/**/*.py' or '**/*.test.*'. "
        "Skips dependencies and caches."
    )
    args_schema: ArgsSchema | None = FindFilesInput

    def _run(self, pattern: str, max_results: int = 50) -> str:
        out: list[tuple[float, str]] = []
        try:
            root, glob_path = _workspace_target(pattern)
        except PermissionError:
            raise ToolException("Path is restricted or inaccessible.") from None
        if (not glob_path.parts or glob_path.anchor or ".." in glob_path.parts
                or len(glob_path.parts) > 32 or glob_path.parts.count("**") > 1):
            raise ToolException("Use a relative glob inside the workspace.")
        for fp in _iter_workspace_files(root, root, include_dirs=True):
            relative = fp.relative_to(root)
            if not _matches_glob(relative.parts, glob_path.parts):
                continue
            try:
                mtime = fp.lstat().st_mtime
            except OSError:
                mtime = 0.0
            out.append((mtime, str(_display_path(fp, root))))
        if not out:
            return f"(no files match {pattern!r})"
        out.sort(reverse=True)                      # most recent first
        paths = [p for _, p in out[:max_results]]
        more = f"\n...[{len(out) - max_results} more]" if len(out) > max_results else ""
        log.info("find_files: %r -> %d file(s)", pattern, len(out))
        return truncate("\n".join(paths) + more, 8000)


registry.register(ReadFileTool())
registry.register(ListDirTool())
registry.register(WriteFileTool())
registry.register(EditFileTool())
registry.register(SearchFilesTool())
registry.register(FindFilesTool())
