"""Read ffmpeg / packager logs: exact error lines and live progress."""
from __future__ import annotations

import re
from pathlib import Path
from typing import List, Optional

import config

ERROR_LINE = re.compile(
    r"error|invalid|failed|no such file|not found|unable to|cannot|could not|unsupported|"
    r"permission denied|out of memory|killed|corrupt|does not contain|unknown encoder|"
    r"too many packets|conversion failed|not divisible|must be|out of range|too (?:large|small|many|high|low)|"
    r"not supported|incorrect|mismatch|no space left|broken pipe|\bE\d{4}\b", re.IGNORECASE)
NOISE = re.compile(r"error_concealment|err_detect|-err|errors=0|error_resilient", re.IGNORECASE)
TIME = re.compile(r"time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)")
ANSI = re.compile(r"\x1b\[[0-9;]*m")
# DRM key / iv in "key=..." or "for key: ..." form; key_id stays visible
SECRET = re.compile(r"(?<![\w-])(key|iv)(\s*[=:]\s*)([^:,\s]+)", re.IGNORECASE)


def mask_secrets(text: str) -> str:
    return SECRET.sub(lambda m: m.group(1) + m.group(2) + "***", text)


def tail_text(path: Path, max_bytes: int = 256 * 1024) -> str:
    try:
        with open(path, "rb") as f:
            f.seek(0, 2)
            size = f.tell()
            f.seek(max(0, size - max_bytes))
            return mask_secrets(ANSI.sub("", f.read().decode("utf-8", errors="replace")))
    except OSError:
        return ""


def tail_lines(path: Path, lines: int = 200) -> List[str]:
    text = tail_text(path).replace("\r", "\n")
    return [l for l in text.split("\n") if l.strip()][-lines:]


def ffmpeg_logs(entryid: str) -> List[Path]:
    """<entryid>.log (single run) or <entryid>_<vbr>.log (parallel CPU mode)."""
    d = config.FFMPEG_LOG_DIR
    single = d / ("%s.log" % entryid)
    per_rendition = sorted(p for p in d.glob("%s_*.log" % entryid) if p.stem[len(entryid) + 1:].isdigit())
    return ([single] if single.exists() else []) + per_rendition


def packager_log(entryid: str) -> Path:
    return config.PACKAGING_LOG_DIR / ("%s.log" % entryid)


def error_lines(text: str, limit: int = 20) -> List[str]:
    found, seen = [], set()
    for line in text.replace("\r", "\n").split("\n"):
        line = line.strip()
        if not line or line.startswith("# ") or not ERROR_LINE.search(line) or NOISE.search(line) or line in seen:
            continue
        seen.add(line)
        found.append(line)
    return found[-limit:]


def ffmpeg_error(entryid: str) -> str:
    parts = []
    for path in ffmpeg_logs(entryid):
        lines = error_lines(tail_text(path))
        if lines:
            parts.append("[%s]\n%s" % (path.name, "\n".join(lines)))
    return "\n\n".join(parts)


def packager_error(entryid: str) -> str:
    text = tail_text(packager_log(entryid))
    lines = error_lines(text) or [l for l in text.splitlines() if l.strip() and not l.startswith("# ")][-10:]
    return "\n".join(lines)


def progress(entryid: str, duration_seconds: float) -> Optional[float]:
    """Transcode progress 0-100 from the last time= in the ffmpeg report(s);
    with several logs (parallel mode) the slowest rendition counts."""
    chunks = config.FFMPEG_LOG_DIR / ("%s.chunks" % entryid)     # chunked mode: tasks done / total
    if chunks.exists():
        try:
            done, total = (int(x) for x in chunks.read_text().split()[:2])
            return round(100.0 * done / total, 1) if total else None
        except (OSError, ValueError):
            return None
    if not duration_seconds or duration_seconds <= 0:
        return None
    values = []
    for path in ffmpeg_logs(entryid):
        matches = TIME.findall(tail_text(path, 64 * 1024))
        if matches:
            h, m, s = matches[-1]
            values.append(min(100.0, (int(h) * 3600 + int(m) * 60 + float(s)) / duration_seconds * 100))
        else:
            values.append(0.0)
    return round(min(values), 1) if values else None
