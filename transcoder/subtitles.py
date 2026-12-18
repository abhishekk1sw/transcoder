"""SRT -> WebVTT for Shaka Packager.

CLI (same as the old srtvtt.py):  python3 subtitles.py input.srt output.vtt
"""
from __future__ import annotations

import enum
import logging
import os
import re
import sys
from pathlib import Path
from typing import List, Tuple

import config
from job import Job

log = logging.getLogger(__name__)

TIMESTAMP = re.compile(r"^\s*(\d{1,2}:\d{2}:\d{2})[,.](\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2})[,.](\d{3})(.*)$")


class SubtitleResult(enum.Enum):
    NONE = "none"        # job has no subtitles
    OK = "ok"            # every subtitle converted
    FAILED = "failed"    # at least one subtitle could not be converted


def srt_to_vtt(srt_file: Path, vtt_file: Path) -> bool:
    try:
        text = Path(srt_file).read_text(encoding="utf-8-sig", errors="replace")
    except OSError as e:
        log.error("Cannot read subtitle %s: %s", srt_file, e)
        return False

    cues = []
    for block in re.split(r"\n\s*\n", text.replace("\r\n", "\n").replace("\r", "\n")):
        lines = [l for l in block.strip("\n").split("\n")]
        # Drop the numeric cue index if the timestamp follows it
        if len(lines) > 1 and lines[0].strip().isdigit() and TIMESTAMP.match(lines[1]):
            lines = lines[1:]
        if not lines or not TIMESTAMP.match(lines[0]):
            continue
        m = TIMESTAMP.match(lines[0])
        timing = "%s.%s --> %s.%s%s" % (m.group(1).zfill(8), m.group(2), m.group(3).zfill(8), m.group(4), m.group(5))
        cues.append("\n".join([timing] + [l.rstrip() for l in lines[1:]]))

    if not cues:
        log.error("No valid SRT cues in %s", srt_file)
        return False
    Path(vtt_file).parent.mkdir(parents=True, exist_ok=True)
    Path(vtt_file).write_text("WEBVTT\n\n" + "\n\n".join(cues) + "\n", encoding="utf-8")
    return True


def vtt_path(subtitle_path: str) -> Path:
    """Where the packager reads the converted file from."""
    return config.SUBTITLE_DIR / (Path(subtitle_path).stem + ".vtt")


def prepare(job: Job) -> Tuple[SubtitleResult, List[Tuple[str, Path]]]:
    """Convert every subtitle; return the result and the tracks ready to package."""
    if not job.subtitles:
        log.info("%s: no subtitles", job.entryid)
        return SubtitleResult.NONE, []
    ready = []
    for code, path in job.subtitles:
        srt = Path(os.path.splitext(path)[0] + ".srt")
        vtt = vtt_path(path)
        if srt_to_vtt(srt, vtt):
            ready.append((code, vtt))
        else:
            log.error("%s: subtitle %s (%s) failed", job.entryid, srt, code)
    result = SubtitleResult.OK if len(ready) == len(job.subtitles) else SubtitleResult.FAILED
    return result, ready


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print("Usage: python3 subtitles.py input.srt output.vtt")
        sys.exit(2)
    sys.exit(0 if srt_to_vtt(Path(sys.argv[1]), Path(sys.argv[2])) else 1)
