"""Local staging for output folders on S3 (or other FUSE) mounts.

S3 mounts (mountpoint-s3, s3fs, goofys, rclone) can only write a new file from start to
end. ffmpeg's `-movflags +faststart` re-opens the MP4 to move the index to the front, and
the packager and chunked mode write many work files, so writing straight to the mount fails
("Unable to re-open ... output file for shifting data").

When staging is on, a job writes its MP4s and HLS output under LOCAL_WORK_DIR/<entryid>/,
and publish() copies the finished files to the real destination with plain sequential
writes (deleting an old file of the same name first, as S3 mounts don't overwrite in place).

STAGE_OUTPUT: auto (stage when dest_path is on a FUSE mount), always, never.
"""
from __future__ import annotations

import logging
import os
import shutil
from pathlib import Path
from typing import List, Optional

import config

log = logging.getLogger(__name__)


def mount_of(path: str) -> tuple:
    """(mount point, filesystem type) holding `path`, from /proc/mounts."""
    target = os.path.realpath(path)
    best = ("/", "")
    try:
        with open("/proc/mounts") as f:
            for line in f:
                parts = line.split()
                if len(parts) < 3:
                    continue
                point = parts[1].replace("\\040", " ")
                if (target == point or target.startswith(point.rstrip("/") + "/")) and len(point) >= len(best[0]):
                    best = (point, parts[2])
    except OSError:
        pass
    return best


def should_stage(dest_path: str) -> bool:
    mode = config.STAGE_OUTPUT
    if mode == "always":
        return True
    if mode == "never":
        return False
    point, fstype = mount_of(dest_path)
    return fstype.startswith("fuse")          # fuse.s3fs, fuse.mountpoint-s3, fuse.goofys, fuse.rclone ...


def start(job, need_existing_mp4: bool = False) -> Optional[Path]:
    """Point the job's MP4 and HLS folders at a local work folder when staging applies.

    need_existing_mp4: a repackage reads renditions encoded earlier, so copy them in first.
    Returns the work folder, or None when the job writes to its destination directly."""
    if not should_stage(job.dest_path):
        return None
    work = config.LOCAL_WORK_DIR / job.entryid
    shutil.rmtree(work, ignore_errors=True)
    (work / "mp4").mkdir(parents=True)
    dest_mp4 = job.dest_mp4_dir
    job.work_root = str(work)
    point, fstype = mount_of(job.dest_path)
    log.info("%s: %s is on %s (%s): writing to %s, copying there when done",
             job.entryid, job.dest_path, point, fstype or "?", work)
    if need_existing_mp4:
        for r in job.renditions:
            src = Path(dest_mp4) / Path(job.rendition_mp4(r.vbr)).name
            if src.exists():
                log.info("%s: copying %s for repackaging", job.entryid, src)
                shutil.copyfile(src, job.rendition_mp4(r.vbr))
    return work


def _copy_new(src: Path, dst: Path) -> None:
    """Sequential copy that also works on S3 mounts: remove the old file, then write."""
    try:
        dst.unlink()
    except FileNotFoundError:
        pass
    with open(src, "rb") as fin, open(dst, "wb") as fout:
        shutil.copyfileobj(fin, fout, 8 * 1024 * 1024)


def publish(job) -> List[str]:
    """Copy the staged MP4s and HLS folder to the destination. Returns problems ([] = ok)."""
    if not job.work_root:
        return []
    work = Path(job.work_root)
    problems = []
    for local_dir, dest_dir in ((work / "mp4", Path(job.dest_mp4_dir)),
                                (work / "hls" / job.entryid, Path(job.dest_hls_dir))):
        if not local_dir.is_dir():
            continue
        try:
            dest_dir.mkdir(parents=True, exist_ok=True)
        except OSError as e:
            problems.append("cannot create %s: %s" % (dest_dir, e))
            continue
        for src in sorted(local_dir.rglob("*")):
            if src.is_dir() or src.name.startswith(".chunks_"):
                continue
            if any(part.startswith(".chunks_") for part in src.relative_to(local_dir).parts):
                continue
            dst = dest_dir / src.relative_to(local_dir)
            try:
                dst.parent.mkdir(parents=True, exist_ok=True)
                _copy_new(src, dst)
            except OSError as e:
                problems.append("%s -> %s: %s" % (src, dst, e))
                if len(problems) >= 10:
                    return problems
    if not problems:
        log.info("%s: copied output from %s to %s", job.entryid, work, job.dest_path)
    return problems


def cleanup(job) -> None:
    if job is not None and job.work_root and not config.CPU_CHUNK_KEEP:
        shutil.rmtree(job.work_root, ignore_errors=True)
