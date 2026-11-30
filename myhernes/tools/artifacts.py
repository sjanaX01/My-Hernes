from contextlib import closing
from dataclasses import dataclass
import json
from pathlib import Path
import re
import sqlite3
from uuid import uuid4

from langchain_core.tools import BaseTool, ToolException
from langchain_core.tools.base import ArgsSchema
from pydantic import BaseModel, Field

from myhernes.tools.utils.context import require_tool_context, tool_data_root
from myhernes.tools.utils.registry import registry


MAX_ARTIFACT_BYTES = 128 * 1024
MAX_FILENAME_LENGTH = 100
_ARTIFACT_ID = re.compile(r"[0-9a-f]{32}")
_FILENAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9 _.\-]*")
_RESERVED_STEM = re.compile(r"CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]", re.IGNORECASE)
_TEXT_SUFFIXES = {".txt", ".md", ".json", ".csv", ".tsv"}
_MEDIA_SUFFIXES = {".png", ".mp3", ".wav", ".mp4"}
_SCHEMA = """
CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT NOT NULL PRIMARY KEY,
    filename TEXT NOT NULL,
    content BLOB NOT NULL
)
"""


@dataclass(frozen=True)
class TextArtifact:
    filename: str
    content: bytes


def _database_path() -> Path:
    return tool_data_root() / "artifacts.sqlite3"


def _valid_filename(filename: str, suffixes: set[str] = _TEXT_SUFFIXES) -> bool:
    stem = filename.split(".", 1)[0].rstrip()
    return (
        len(filename) <= MAX_FILENAME_LENGTH
        and _FILENAME.fullmatch(filename) is not None
        and _RESERVED_STEM.fullmatch(stem) is None
        and Path(filename).suffix.lower() in suffixes
    )


def read_artifact(artifact_id: str) -> TextArtifact | None:
    """Read a generated file from the local workspace by its opaque ID."""
    if not isinstance(artifact_id, str) or not _ARTIFACT_ID.fullmatch(artifact_id):
        return None
    database = _database_path()
    if not database.is_file():
        return None
    uri = database.resolve().as_uri() + "?mode=rw"
    with closing(sqlite3.connect(uri, uri=True, timeout=5)) as connection:
        table = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'artifacts'"
        ).fetchone()
        if table is None:
            return None
        row = connection.execute(
            "SELECT filename, content FROM artifacts WHERE id = ?", (artifact_id,)
        ).fetchone()
    if row is None:
        return None
    filename, content = row
    if not isinstance(filename, str) or not _valid_filename(filename, _TEXT_SUFFIXES | _MEDIA_SUFFIXES) or not isinstance(content, bytes):
        return None
    return TextArtifact(filename, content)


def _store_artifact(filename: str, content: bytes) -> str:
    database = _database_path()
    database.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with closing(sqlite3.connect(database, timeout=5)) as connection, connection:
        connection.execute(_SCHEMA)
        for _ in range(3):
            artifact_id = uuid4().hex
            inserted = connection.execute(
                "INSERT INTO artifacts (id, filename, content) VALUES (?, ?, ?) "
                "ON CONFLICT(id) DO NOTHING",
                (artifact_id, filename, content),
            )
            if inserted.rowcount == 1:
                return artifact_id
    raise ToolException("Could not allocate an artifact ID.")


def store_media_artifact(filename: str, content: bytes) -> str:
    if not _valid_filename(filename, _MEDIA_SUFFIXES) or not 0 < len(content) <= 16 * 1024 * 1024:
        raise ToolException("The generated media could not be stored.")
    try:
        identifier = _store_artifact(filename, content)
    except (OSError, sqlite3.Error):
        raise ToolException("Could not save the generated media.") from None
    return json.dumps({"id": identifier, "filename": filename,
                       "download_path": f"/api/workspace/v1/artifacts/{identifier}"})


class CreateArtifactInput(BaseModel):
    filename: str = Field(
        min_length=1, max_length=MAX_FILENAME_LENGTH,
        description="A descriptive filename ending in .txt, .md, .json, .csv, or .tsv.",
    )
    content: str = Field(
        min_length=1, max_length=MAX_ARTIFACT_BYTES,
        description="The complete text of the generated file, at most 128 KiB in UTF-8.",
    )


class CreateArtifactTool(BaseTool):
    name: str = "create_artifact"
    description: str = (
        "Save generated text as a downloadable file in the current workspace. "
        "Provide the filename and complete text, then tell the user the file is "
        "available on the tool card's Download button."
    )
    args_schema: ArgsSchema | None = CreateArtifactInput

    def _run(self, filename: str, content: str) -> str:
        require_tool_context()
        if not _valid_filename(filename):
            raise ToolException(
                "Use a filename with letters, numbers, spaces, dots, dashes, or "
                "underscores, ending in .txt, .md, .json, .csv, or .tsv."
            )
        try:
            encoded = content.encode("utf-8")
        except UnicodeEncodeError:
            raise ToolException("Artifact content must be valid UTF-8 text.") from None
        if not 0 < len(encoded) <= MAX_ARTIFACT_BYTES:
            raise ToolException("Artifact content must be between 1 byte and 128 KiB in UTF-8.")
        try:
            artifact_id = _store_artifact(filename, encoded)
        except (OSError, sqlite3.Error):
            raise ToolException("Could not save the artifact.") from None
        return json.dumps({
            "id": artifact_id,
            "filename": filename,
            "download_path": f"/api/workspace/v1/artifacts/{artifact_id}",
        })


registry.register(CreateArtifactTool())
