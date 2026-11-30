"""Transactional conversation snapshots, including the agent's turn receipts."""
import json
import os
import sqlite3
import time
from contextlib import closing, contextmanager
from pathlib import Path
from uuid import UUID


def is_canonical_uuid(identifier):
    try:
        return str(UUID(identifier)) == identifier
    except ValueError:
        return False


@contextmanager
def database(directory):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = directory / "sessions.sqlite3"
    if os.name != "nt" and not path.exists():
        path.touch(mode=0o600)
    with closing(sqlite3.connect(path, timeout=30)) as db, db:
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version > 1:
            raise ValueError("This conversation database requires a newer MyHernes version.")
        if version == 0:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("PRAGMA user_version").fetchone()[0] == 0:
                db.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, modified INTEGER NOT NULL, payload BLOB NOT NULL)")
                db.execute("CREATE INDEX sessions_by_time ON sessions(modified DESC)")
                for path in directory.glob("*.json"):
                    if is_canonical_uuid(path.stem) and not path.is_symlink():
                        db.execute("INSERT INTO sessions VALUES (?, ?, ?)",
                                   (path.stem, path.stat().st_mtime_ns, path.read_bytes()))
                db.execute("PRAGMA user_version = 1")
            db.commit()
        yield db


def save(directory, data):
    payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
    with database(directory) as db:
        db.execute("INSERT INTO sessions VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET "
                   "modified=max(excluded.modified, sessions.modified+1), payload=excluded.payload",
                   (data["id"], time.time_ns(), payload))


def read(directory, identifier):
    with database(directory) as db:
        row = db.execute("SELECT payload, modified FROM sessions WHERE id=?", (identifier,)).fetchone()
    if row is None:
        return None
    return json.loads(row[0]), row[1]


def entries(directory, limit=-1):
    with database(directory) as db:
        return db.execute("SELECT id, modified, length(payload) FROM sessions ORDER BY modified DESC LIMIT ?", (limit,)).fetchall()


def delete(directory, identifier):
    with database(directory) as db:
        removed = db.execute("DELETE FROM sessions WHERE id=?", (identifier,)).rowcount == 1
        if removed and is_canonical_uuid(identifier):
            (Path(directory) / f"{identifier}.json").unlink(missing_ok=True)
        return removed
