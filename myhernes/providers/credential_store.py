"""Per-user storage for local provider connections. Never store tokens in the repo."""
import json
import os
import re
from pathlib import Path
from tempfile import NamedTemporaryFile

from filelock import FileLock


def _directory() -> Path:
    if os.name == "nt":
        base = Path(os.environ["LOCALAPPDATA"])
    else:
        base = Path.home() / ".local" / "state"
    return base / "MyHernes" / "connections"


def _path(name: str) -> Path:
    if not re.fullmatch(r"[a-z0-9_-]+", name):
        raise ValueError("Invalid credential record name")
    return _directory() / (name + ".bin")


def _private_directory(path: Path) -> None:
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction()):
        raise PermissionError("Credential storage requires a private directory.")
    if os.name != "nt":
        path.chmod(0o700)
        return
    import ntsecuritycon
    import win32api
    import win32con
    import win32security as security
    # A Windows chmod is insufficient. Remove inherited access and make
    # temporary files inherit only the current operating-system user's ACE.
    token = security.OpenProcessToken(win32api.GetCurrentProcess(), win32con.TOKEN_QUERY)
    try:
        user = security.GetTokenInformation(token, security.TokenUser)[0]
    finally:
        token.Close()
    permissions = security.ACL()
    permissions.AddAccessAllowedAceEx(
        security.ACL_REVISION, win32con.OBJECT_INHERIT_ACE | win32con.CONTAINER_INHERIT_ACE,
        ntsecuritycon.FILE_ALL_ACCESS, user,
    )
    security.SetNamedSecurityInfo(
        str(path), security.SE_FILE_OBJECT,
        security.DACL_SECURITY_INFORMATION | security.PROTECTED_DACL_SECURITY_INFORMATION,
        None, None, permissions, None,
    )


def record_lock(name: str) -> FileLock:
    path = _path(name)
    _private_directory(path.parent)
    return FileLock(str(path) + ".lock", timeout=30, mode=0o600)


def read_record(name: str) -> dict:
    try:
        data = _path(name).read_bytes()
    except FileNotFoundError:
        return {}
    return json.loads(data)


def write_record(name: str, record: dict) -> None:
    path = _path(name)
    _private_directory(path.parent)
    data = json.dumps(record).encode("utf-8")
    temporary = None
    try:
        with NamedTemporaryFile(dir=path.parent, delete=False) as f:
            temporary = Path(f.name)
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temporary, path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
