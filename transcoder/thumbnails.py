"""Poster thumbnail and seek-preview sprite."""
from __future__ import annotations

import logging
import math
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import config
import jobqueue
import media
from job import Job

log = logging.getLogger(__name__)


def make_thumbnail(job: Job, source: str) -> bool:
    """<thumb_path>/<entryid>.jpg from the first keyframe after 30 s.
    Skipped when the CMS already supplied a thumbnail."""
    if job.thumb_url:
        log.info("%s: thumbnail supplied by CMS", job.entryid)
        return True
    os.makedirs(job.thumb_path, exist_ok=True)
    output = os.path.join(job.thumb_path, "%s.jpg" % job.entryid)
    try:
        seek = min(30.0, float(media.duration(source)) / 3)   # short clips: a third of the way in
    except ValueError:
        seek = 30.0
    if os.path.exists(output):
        os.remove(output)
    written = lambda: os.path.exists(output) and os.path.getsize(output) > 0
    base = [config.FFMPEG, "-v", "error", "-ss", "%.2f" % seek, "-y", "-i", source]
    # prefer a keyframe (sharpest); sources with long GOPs may have none after the seek point,
    # so fall back to the first decoded frame. ffmpeg exits 0 even when it wrote nothing.
    subprocess.call(base + ["-vf", "select=eq(pict_type\\,I)", "-vframes", "1", output], stdin=subprocess.DEVNULL)
    if not written():
        subprocess.call(base + ["-vframes", "1", output], stdin=subprocess.DEVNULL)
    ok = written()
    (log.info if ok else log.error)("%s: thumbnail %s", job.entryid, "created" if ok else "failed")
    return ok


def make_sprite(job: Job) -> bool:
    """<sprite_path>/<entryid>.webp: a grid of SPRITE_FRAMES frames evenly spread
    over the video, from the first rendition. Stores frame count and interval
    in query_mgr (sprite, sprite_duration) for the player."""
    from PIL import Image   # only needed here

    if not job.renditions or not job.sprite_path:
        log.warning("%s: sprite skipped (no rendition or sprite_path)", job.entryid)
        return False
    source = job.rendition_mp4(job.renditions[0].vbr)
    try:
        seconds = float(media.duration(job.video_url) or media.duration(source))
    except ValueError:
        log.error("%s: sprite skipped, unknown duration", job.entryid)
        return False
    interval = max(1, int(seconds) // config.SPRITE_FRAMES)
    w, h, columns = config.SPRITE_WIDTH, config.SPRITE_HEIGHT, config.SPRITE_COLUMNS

    tmp = Path(tempfile.mkdtemp(prefix="sprite_%s_" % job.entryid))
    try:
        # one decode pass: keep a frame every `interval` seconds, scaled to tile size
        select = "select='isnan(prev_selected_t)+gte(t-prev_selected_t,%d)',scale=%d:%d" % (interval, w, h)
        cmd = [config.FFMPEG, "-v", "error", "-i", source, "-vf", select, "-vsync", "vfr",
               "-q:v", "3", str(tmp / "%05d.jpg")]
        if subprocess.call(cmd, stdin=subprocess.DEVNULL) != 0:
            log.error("%s: sprite frame extraction failed", job.entryid)
            return False
        frames = sorted(tmp.glob("*.jpg"))
        if not frames:
            log.error("%s: sprite produced no frames", job.entryid)
            return False

        rows = math.ceil(len(frames) / columns)
        sheet = Image.new("RGB", (w * columns, h * rows))
        for i, frame in enumerate(frames):
            with Image.open(frame) as img:
                sheet.paste(img, ((i % columns) * w, (i // columns) * h))
        os.makedirs(job.sprite_path, exist_ok=True)
        sheet.save(os.path.join(job.sprite_path, "%s.webp" % job.entryid), "webp",
                   quality=config.SPRITE_QUALITY)
        jobqueue.set_sprite(job.entryid, len(frames), interval)
        log.info("%s: sprite saved (%d frames, every %ds)", job.entryid, len(frames), interval)
        return True
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
