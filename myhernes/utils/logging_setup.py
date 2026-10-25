import contextvars
import logging
import os
import re
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path


log = logging.getLogger(__name__)

_FORMAT = "%(asctime)s %(levelname)-7s %(name)s: %(message)s"


def setup_logging(log_dir: Path | str, level: int = logging.INFO) -> None:
    """Configure the root logger once, at startup.

    Sends INFO+ to both console and a rotating file inside ``log_dir`` so
    the module loggers (`logging.getLogger(__name__)`) start emitting.
    """
    log_dir = Path(log_dir)
    log_dir.mkdir(parents=True, exist_ok=True)
    logfile = log_dir / "myhernes.log"

    root = logging.getLogger()
    root.setLevel(level)
    root.handlers.clear()

    formatter = logging.Formatter(_FORMAT)

    file_handler = RotatingFileHandler(logfile, maxBytes=2_000_000, backupCount=5, encoding="utf-8")
    file_handler.setLevel(level)
    file_handler.setFormatter(formatter)
    root.addHandler(file_handler)

    console_handler = logging.StreamHandler(sys.stderr)
    console_handler.setLevel(level)
    console_handler.setFormatter(formatter)
    root.addHandler(console_handler)

    log.info("logging configured: file=%s level=%s", logfile, logging.getLevelName(level))