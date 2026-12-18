"""ffprobe helpers."""
from __future__ import annotations

import json
import logging
import subprocess
from typing import Optional

import config

log = logging.getLogger(__name__)


def probe(path: str) -> Optional[dict]:
    cmd = [config.FFPROBE, "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", path]
    result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    if result.returncode != 0:
        log.error("ffprobe failed for %s", path)
        return None
    try:
        return json.loads(result.stdout)
    except ValueError:
        log.error("ffprobe returned invalid JSON for %s", path)
        return None


def streams(info: Optional[dict], codec_type: str) -> list:
    if not info:
        return []
    return [s for s in info.get("streams", []) if s.get("codec_type") == codec_type]


def has_audio(path: str) -> bool:
    return bool(streams(probe(path), "audio"))


def duration(path: str) -> str:
    """Container duration in seconds as ffprobe prints it ('' if unknown)."""
    cmd = [config.FFPROBE, "-v", "quiet", "-show_entries", "format=duration",
           "-of", "default=noprint_wrappers=1:nokey=1", path]
    result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    value = result.stdout.decode(errors="replace").strip()
    try:
        float(value)
        return value
    except ValueError:
        return ""


def fps_from_rate(rate: str) -> str:
    """'30000/1001' -> '29.97'"""
    try:
        num, _, den = rate.partition("/")
        return str(round(float(num) / float(den or 1), 2))
    except (ValueError, ZeroDivisionError):
        return ""
