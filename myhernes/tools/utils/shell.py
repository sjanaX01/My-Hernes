import os
import queue
import shutil
import signal
import subprocess
import threading
import time
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass

import logging
log = logging.getLogger(__name__)

@dataclass
class ShellResult:
    output: str
    exit_code: int | None        # None when timed out or the shell died
    cwd: str
    timed_out: bool = False


def _clean_env() -> dict[str, str]:
    """Pass through only operating-system variables the shell needs."""
    allowed = {
        "PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP",
        "TMPDIR", "LANG", "LC_ALL",
    }
    env = {key: value for key, value in os.environ.items() if key.upper() in allowed}
    env.update(PAGER="cat", GIT_PAGER="cat", TERM="dumb")
    return env


def truncate(text: str, limit: int = 8000) -> str:
    """Keep the start and the end; errors usually show up at the end."""
    if len(text) <= limit:
        return text
    half = limit // 2
    return f"{text[:half]}\n...[{len(text) - limit} chars omitted]...\n{text[-half:]}"


class Shell(ABC):
    cwd: str

    @abstractmethod
    def run(self, command: str, timeout: int = 30) -> ShellResult: ...

    @abstractmethod
    def close(self) -> None: ...


class PersistentShell(Shell):
    """One long-lived bash process. cd / export / virtualenvs persist between commands."""

    def __init__(self, cwd: str | None = None, shell_path: str | None = None):
        self.cwd = cwd or os.getcwd()
        self._shell_path = shell_path or shutil.which("bash") or "/bin/bash"
        self._lock = threading.Lock()
        self._proc: subprocess.Popen | None = None
        self._lines: queue.Queue = queue.Queue()
        self._start()


    def _start(self) -> None:
        self._proc = subprocess.Popen(
            [self._shell_path, "--noprofile", "--norc"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,        # merge stderr into stdout
            text=True,
            bufsize=1,
            cwd=self.cwd,
            env=_clean_env(),
            start_new_session=True,          # own process group, so we can kill children too
        )
        self._lines = queue.Queue()
        threading.Thread(
            target=self._reader, args=(self._proc, self._lines), daemon=True
        ).start()

    @staticmethod
    def _reader(proc: subprocess.Popen, q: queue.Queue) -> None :
        for line in proc.stdout:             # blocks in a thread, so run() can time out
            q.put(line)
        q.put(None)                          # EOF: the shell exited

    def _kill(self) -> None:
        try:
            os.killpg(self._proc.pid, signal.SIGKILL)   # kills the shell and its children
        except ProcessLookupError:
            pass
        self._proc.wait()


    def run(self, command: str, timeout: int = 30) -> ShellResult:
        log.info("shell run (timeout=%ds)", timeout)

        with self._lock:
            if self._proc.poll() is not None:
                self._start()

            marker = f"__DONE_{uuid.uuid4().hex}__"
            # After the command, print a unique marker with the exit code and cwd.
            script = (
                f"{command}\n"
                f"__rc=$?\n"
                f"printf '\\n{marker}%s:%s\\n' \"$__rc\" \"$PWD\"\n"
            )
            try:
                self._proc.stdin.write(script)
                self._proc.stdin.flush()
            except BrokenPipeError:
                self._start()
                return ShellResult("Shell had died and was restarted. Retry.", None, self.cwd)

            lines: list[str] = []
            deadline = time.monotonic() + timeout
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    self._kill()
                    self._start()            # fresh shell, in the last known cwd
                    return ShellResult("".join(lines).rstrip("\n"), None, self.cwd, timed_out=True)
                try:
                    line = self._lines.get(timeout=remaining)
                except queue.Empty:
                    continue                 # loop re-checks the deadline

                if line is None:             # shell exited (e.g. the command was `exit`)
                    self._start()
                    out = "".join(lines).rstrip("\n") + "\n[shell exited and was restarted]"
                    return ShellResult(out, None, self.cwd)

                if marker in line:
                    _, _, tail = line.partition(marker)
                    rc, _, cwd = tail.strip().partition(":")
                    self.cwd = cwd or self.cwd
                    try:
                        code = int(rc)
                    except ValueError:
                        code = None
                    return ShellResult("".join(lines).rstrip("\n"), code, self.cwd)

                lines.append(line)

    def close(self) -> None:
        if self._proc and self._proc.poll() is None:
            self._kill()


class StatelessShell(Shell):
    """Fallback (e.g. Windows without bash): one process per command, no cd persistence."""

    def __init__(self, cwd: str | None = None):
        self.cwd = cwd or os.getcwd()

    def run(self, command: str, timeout: int = 30) -> ShellResult:
        try:
            p = subprocess.run(
                command, shell=True, capture_output=True, text=True,
                timeout=timeout, cwd=self.cwd, env=_clean_env(),
                stdin=subprocess.DEVNULL,
            )
        except subprocess.TimeoutExpired as e:
            partial = e.stdout.decode() if isinstance(e.stdout, bytes) else (e.stdout or "")
            return ShellResult(partial, None, self.cwd, timed_out=True)
        out = p.stdout + (("\n" + p.stderr) if p.stderr else "")
        return ShellResult(out.rstrip("\n"), p.returncode, self.cwd)

    def close(self) -> None:
        pass


def create_shell(cwd: str | None = None) -> Shell:
    if os.name == "nt" or not shutil.which("bash"):
        return StatelessShell(cwd)
    return PersistentShell(cwd)