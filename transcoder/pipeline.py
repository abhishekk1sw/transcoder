"""The job runners the workers call, one per queue.

    transcode (GPU or CPU): encode renditions -> post-process
    repackage:              post-process existing renditions
    catchup:                package pre-encoded renditions, then delete them from CATCHUP_SOURCE_DIR

post-process = thumbnail -> subtitles -> package (clear or DRM) -> sprite

Every step is written to query_mgr.stage, and a failure stores the exact
ffmpeg / packager / Python error in query_mgr.error_detail for the dashboard.
"""
from __future__ import annotations

import csv
import glob
import logging
import os
import shutil
import time
import traceback
from datetime import datetime
from pathlib import Path
from typing import List, Optional, Tuple

import config
import db
import diagnostics
import encode
import jobqueue
import media
import packaging
import subtitles
import storage
import thumbnails
from job import Job, load_job
from statuses import ErrorCode, Status
from subtitles import SubtitleResult

log = logging.getLogger(__name__)

MAX_DETAIL = 8000


def final_status(transcoded: bool, packaged: bool, subs: SubtitleResult) -> Tuple[int, str]:
    if not transcoded:
        return Status.FAILED, ErrorCode.TRANSCODE_FAILED
    if not packaged:
        return Status.FAILED, ErrorCode.PACKAGING_FAILED
    return Status.DONE, {
        SubtitleResult.NONE: ErrorCode.SUBTITLE_NOT_FOUND,
        SubtitleResult.OK: ErrorCode.READY,
        SubtitleResult.FAILED: ErrorCode.SUBTITLE_FAILED,
    }[subs]


def _clock() -> str:
    return datetime.now().strftime("%H:%M:%S")


def _append_csv(path: Path, row: list) -> None:
    with open(path, "a", newline="") as f:
        csv.writer(f).writerow(row)


class _Run:
    """Timing, stage tracking, error capture, final status and CSV bookkeeping."""

    def __init__(self, entryid: str, csv_path: Path, worker: str):
        self.entryid, self.csv_path = entryid, csv_path
        self.job: Optional[Job] = None
        self.transcoded = self.packaged = False
        self.subs = SubtitleResult.NONE
        self.problems: List[str] = []          # human-readable notes for error_detail
        self.defer_upload = False              # staged output goes to upload_manager.py
        self.started, self.t0 = _clock(), time.time()
        jobqueue.set_started(entryid, self.started, worker)

    def stage(self, name: str) -> None:
        log.info("%s: %s", self.entryid, name)
        jobqueue.set_stage(self.entryid, name)

    def note(self, title: str, detail: str, fatal: bool = False) -> None:
        """fatal notes (what made the job fail) go first, warnings after."""
        text = "== %s ==\n%s" % (title, diagnostics.mask_secrets(detail.strip()) or "(no output captured)")
        if fatal:
            self.problems.insert(sum(1 for p in self.problems if p.startswith("!")), "!" + text)
        else:
            self.problems.append(text)

    def crashed(self, where: str) -> None:
        log.exception("%s: %s crashed", self.entryid, where)
        self.note("%s crashed" % where, traceback.format_exc(), fatal=True)

    def post_process(self, thumbnail_source: str) -> None:
        job = self.job
        self.stage("thumbnail")
        if not thumbnails.make_thumbnail(job, thumbnail_source):
            self.note("Thumbnail failed (job continues)", "Could not grab a frame from %s" % thumbnail_source)

        self.stage("subtitles")
        self.subs, ready = subtitles.prepare(job)
        if self.subs == SubtitleResult.FAILED:
            bad = [p for c, p in job.subtitles if c not in {code for code, _ in ready}]
            self.note("Subtitle conversion failed (packaged without it)",
                      "No valid SRT cues in:\n" + "\n".join(bad))

        self.stage("packaging")
        self.packaged = packaging.package(job, ready)
        if not self.packaged:
            self.note("Shaka Packager failed (%s)" % ("DRM" if job.is_drm else "clear"),
                      diagnostics.packager_error(self.entryid), fatal=True)
            return

        if job.sprite_enabled:
            self.stage("sprite")
            if not thumbnails.make_sprite(job):
                self.note("Sprite failed (job continues)", "See transcoding.log for %s" % self.entryid)

        if job.work_root:                     # staged locally (S3 mount): copy to the destination
            if config.DEFER_UPLOAD and self.packaged:
                self.defer_upload = True      # finish() queues it for upload_manager.py
                return
            self.stage("uploading")
            problems = storage.publish(job)
            if problems:
                self.packaged = False
                self.note("Could not copy the output to %s" % job.dest_path, "\n".join(problems), fatal=True)

    def finish(self) -> None:
        status, error = final_status(self.transcoded, self.packaged, self.subs)
        duration = media.duration(self.job.video_url) if (self.job and self.transcoded) else ""
        minutes = int((time.time() - self.t0) / 60)
        detail = "\n\n".join(p.lstrip("!") for p in self.problems)[:MAX_DETAIL] or None
        if self.defer_upload and status == Status.DONE:
            # done locally: upload_manager.py copies it to dest_path and sets the final status;
            # this job's slot is free for the next file now
            log.info("%s: encoded and packaged in %s min, queued for upload (error code %s)",
                     self.entryid, minutes, error)
            jobqueue.set_status(self.entryid, Status.UPLOAD_QUEUED, error, duration=duration,
                                error_detail=detail, stage="upload queued")
            _append_csv(self.csv_path, [self.entryid, self.job.created_at, self.started, _clock(), minutes])
            return
        storage.cleanup(self.job)
        log.info("%s: finished status=%s error=%s in %s min", self.entryid, status, error, minutes)
        try:
            jobqueue.set_status(self.entryid, status, error, duration=duration, error_detail=detail,
                                finished_at=_clock(), stage="done" if status == Status.DONE else None)  # failed: keep last step
        finally:
            _append_csv(self.csv_path, [self.entryid, self.job.created_at if self.job else "",
                                        self.started, _clock(), minutes])


def _transcode(entryid: str, gpu: Optional[int]) -> None:
    run = _Run(entryid, config.JOB_ENTRY_CSV, "cpu" if gpu is None else "gpu%s" % gpu)
    try:
        run.job = job = load_job(entryid)
        if not job.renditions:
            run.stage("transcoding")
            log.error("%s: no renditions to encode", entryid)
            run.note("No renditions to encode", job.profile_problem(), fatal=True)
            run.finish()
            return
        storage.start(job)
        if gpu is None:
            info = media.probe(job.video_url)
            commands = encode.cpu_commands(job, info)
        else:
            input_format = encode.gpu_input_format(job.codec_name, job.pix_fmt)
            if input_format is None:
                log.warning("%s: %s/%s can't be GPU-decoded, moving to CPU queue",
                            entryid, job.codec_name, job.pix_fmt)
                jobqueue.set_status(entryid, Status.CPU_QUEUED, ErrorCode.NONE, stage="moved to CPU")
                return
            commands = [("", encode.gpu_command(job, gpu, input_format))]
        run.stage("transcoding")
        log.info("%s: transcoding on %s, %d renditions", entryid,
                 "CPU (%s)" % encode.cpu_mode() if gpu is None else "GPU %s" % gpu, len(job.renditions))
        encode.prepare_output_dirs(job)
        # reports and progress of an earlier run would mix with this one
        (config.FFMPEG_LOG_DIR / ("%s.chunks" % entryid)).unlink(missing_ok=True)
        for old in diagnostics.ffmpeg_logs(entryid):
            old.unlink(missing_ok=True)
        if gpu is None and encode.cpu_mode() == "chunked":
            import chunked
            run.transcoded = chunked.encode(job, info)
        else:
            run.transcoded = encode.run_ffmpeg_many(commands, entryid)
            shutil.rmtree(encode.passlog_dir(job), ignore_errors=True)     # two-pass stats
        if not run.transcoded:
            run.note("ffmpeg failed", diagnostics.ffmpeg_error(entryid), fatal=True)
        else:
            missing = _missing_renditions(job)
            if missing:
                run.transcoded = False
                run.note("Encoder finished but renditions are missing", "\n".join(missing), fatal=True)
            else:
                run.post_process(job.video_url)
    except Exception:
        run.crashed("transcode job")
    run.finish()


UPLOAD_ATTEMPTS = 3


def run_upload(entryid: str) -> None:
    """upload_manager.py: copy a job's staged output to dest_path, then set its final status
    (the status and error code its transcode would have had) or PF with the copy errors.
    If the upload job itself crashes (database down ...), the files are kept and it is queued
    again, up to UPLOAD_ATTEMPTS times."""
    work = config.LOCAL_WORK_DIR / entryid
    job, finished = None, False
    try:
        job = load_job(entryid)
        job.work_root = str(work)
        error, detail = jobqueue.result_fields(entryid)
        jobqueue.set_stage(entryid, "uploading")
        t0 = time.time()
        problems = storage.publish(job) if work.is_dir() else \
            ["the local output folder %s is gone (server cleaned or restarted?): transcode again" % work]
        if problems:
            text = "== Could not copy the output to %s ==\n%s" % (job.dest_path, "\n".join(problems))
            log.error("%s: upload failed: %s", entryid, problems[0])
            jobqueue.set_status(entryid, Status.FAILED, ErrorCode.PACKAGING_FAILED,
                                error_detail=(text + ("\n\n" + detail if detail else ""))[:MAX_DETAIL],
                                finished_at=_clock())
        else:
            log.info("%s: uploaded to %s in %.0fs, finished status=2 error=%s",
                     entryid, job.dest_path, time.time() - t0, error)
            jobqueue.set_status(entryid, Status.DONE, error, finished_at=_clock(), stage="done")
        finished = True
    except Exception:
        attempts_file = work / ".upload_attempts"
        try:
            attempts = int(attempts_file.read_text()) + 1 if attempts_file.exists() else 1
            attempts_file.write_text(str(attempts))
        except (OSError, ValueError):
            attempts = UPLOAD_ATTEMPTS
        log.exception("%s: upload job crashed (attempt %d of %d)", entryid, attempts, UPLOAD_ATTEMPTS)
        try:
            if attempts < UPLOAD_ATTEMPTS:
                time.sleep(30)
                jobqueue.set_status(entryid, Status.UPLOAD_QUEUED, stage="upload queued")   # try again
            else:
                finished = True
                jobqueue.set_status(entryid, Status.FAILED, ErrorCode.PACKAGING_FAILED, finished_at=_clock(),
                                    error_detail="== upload job crashed ==\n" + traceback.format_exc()[-MAX_DETAIL:])
        except Exception:
            log.exception("%s: cannot update the upload status; the worker restart requeues it", entryid)
    finally:
        if finished and not config.CPU_CHUNK_KEEP:
            shutil.rmtree(work, ignore_errors=True)


def _missing_renditions(job) -> list:
    """Rendition MP4s that are missing or empty after encoding (or before repackaging)."""
    out = []
    for r in job.renditions:
        path = Path(job.rendition_mp4(r.vbr))
        try:
            size = path.stat().st_size
        except OSError:
            out.append("%s: not found" % path)
            continue
        if size == 0:
            out.append("%s: empty (0 bytes)" % path)
    return out


def run_gpu_transcode(entryid: str, gpu: int) -> None:
    _transcode(entryid, gpu)


def run_cpu_transcode(entryid: str) -> None:
    _transcode(entryid, None)


def run_repackage(entryid: str) -> None:
    run = _Run(entryid, config.JOB_ENTRY_REPACKAGE_CSV, "repack")
    run.transcoded = True      # renditions already exist
    try:
        run.job = job = load_job(entryid)
        if job.renditions:
            storage.start(job, need_existing_mp4=True)
        missing = _missing_renditions(job) if job.renditions else [job.profile_problem()]
        if missing and job.renditions:
            # name the real destination (not the local staging copy) and show what is there
            dest = Path(job.dest_mp4_dir)
            missing = ["%s: not found" % (dest / Path(job.rendition_mp4(r.vbr)).name) for r in job.renditions
                       if not (dest / Path(job.rendition_mp4(r.vbr)).name).exists()] or missing
            try:
                found = sorted(p.name for p in dest.glob("%s_*.mp4" % entryid))
            except OSError:
                found = []
            missing.append("Rendition MP4s of %s in %s: %s" % (entryid, dest, ", ".join(found) if found else "none"))
            missing.append("A repackage (is_packaging=1) needs the MP4s of an earlier transcode with the same"
                           " profile bitrates; send it as a normal transcode (is_packaging=0) instead.")
        if missing:
            run.stage("packaging")
            run.transcoded = False
            run.note("Nothing to repackage", "\n".join(missing), fatal=True)
        else:
            run.post_process(job.rendition_mp4(job.top_rendition.vbr))
    except Exception:
        run.crashed("repackage job")
    run.finish()


def run_catchup(entryid: str) -> None:
    """Pre-encoded catchup renditions: package (clear, no subtitles, muxed audio),
    then delete the source files."""
    jobqueue.set_started(entryid, _clock(), "catchup")
    packaged, job, detail = False, None, None
    try:
        job = load_job(entryid)
        storage.start(job)
        jobqueue.set_stage(entryid, "thumbnail")
        thumbnails.make_thumbnail(job, job.video_url)
        jobqueue.set_stage(entryid, "packaging")
        packaged = packaging.package(job, subtitles=[], drm=False, separate_audio=False)
        if packaged and job.work_root:
            problems = storage.publish(job)
            if problems:
                packaged = False
                detail = "== Could not copy the output to %s ==\n%s" % (job.dest_path, "\n".join(problems))
        if packaged:
            _delete_catchup_sources(entryid)
        elif detail is None:
            detail = "== Shaka Packager failed ==\n" + diagnostics.packager_error(entryid)   # masked
    except Exception:
        log.exception("%s: catchup job crashed", entryid)
        detail = "== catchup job crashed ==\n" + traceback.format_exc()
    finally:
        storage.cleanup(job)
    jobqueue.set_status(entryid, Status.DONE if packaged else Status.FAILED, ErrorCode.NONE,
                        duration=media.duration(job.video_url) if job else "",
                        name=job.name if job else None, error_detail=detail, finished_at=_clock(),
                        stage="done" if packaged else None)


def _delete_catchup_sources(entryid: str) -> None:
    pattern = os.path.join(str(config.CATCHUP_SOURCE_DIR), glob.escape(entryid) + "*")
    for path in glob.glob(pattern):
        try:
            os.remove(path)
            log.info("%s: deleted source %s", entryid, path)
        except OSError as e:
            log.error("%s: could not delete %s: %s", entryid, path, e)
