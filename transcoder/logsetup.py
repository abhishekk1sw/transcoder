"""One logging setup for every process: rotating file + console (tmux pane)."""
from __future__ import annotations

import logging
from logging.handlers import RotatingFileHandler

import config

FORMAT = "%(asctime)s [%(levelname)s] %(processName)s %(name)s: %(message)s"


def setup_logging(filename: str, level: int = logging.INFO) -> None:
    root = logging.getLogger()
    if getattr(root, "_transcoder_configured", False):
        return
    root.setLevel(level)
    formatter = logging.Formatter(FORMAT)

    file_handler = RotatingFileHandler(config.BASE_DIR / filename,
                                       maxBytes=config.LOG_MAX_BYTES, backupCount=1)
    file_handler.setFormatter(formatter)
    root.addHandler(file_handler)

    console = logging.StreamHandler()
    console.setFormatter(formatter)
    root.addHandler(console)

    logging.getLogger("mysql").setLevel(logging.WARNING)
    root._transcoder_configured = True
