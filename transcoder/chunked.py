"""Chunked parallel two-pass x264 encoding (CPU_MODE=chunked).

Same idea as chunked_encode.sh, adapted for HLS output:

  1. plan     the video is cut into chunks of a whole number of GOPs (~CPU_CHUNK_SECONDS),
              so keyframes stay exactly every GOP across chunk joins and line up in every rendition
  2. encode   every chunk x rendition runs as its own task, CPU_CHUNK_THREADS threads each,
              as many at once as the core budget allows; two-pass when CPU_TWO_PASS is on.
              Each task decodes straight from the source with a frame-exact seek (-ss before -i
              plus -frames:v), so open-GOP sources (x265 HEVC, broadcast MPEG-2) lose no frames
              at the cuts, and no split step or chunk copies of the source are needed
  3. audio    encoded once per audio bitrate in the ladder, from the whole source (no gaps)
  4. join     each rendition's chunks are concatenated (stream copy) and muxed with its audio into
              <dest_path>/mp4/<entryid>_<vbr>.mp4, the same file the other modes write

Work files live in LOCAL_WORK_DIR/<entryid>/chunks/ and are removed afterwards. Progress
(tasks done / total) is written to FFMPEG_LOG_DIR/<entryid>.chunks for the dashboard; if a
task fails, its ffmpeg log is copied to FFMPEG_LOG_DIR/<entryid>.log so the exact error shows.
"""
from __future__ import annotations

import logging
import math
import os
import shutil
import subprocess
import threading
from datetime import datetime
import time
from concurrent.futures import FIRST_EXCEPTION, ThreadPoolExecutor, wait
from pathlib import Path
from typing import List, Optional, Tuple

import config
import media
from encode import METADATA, needs_deinterlace
from job import Job, Rendition

log = logging.getLogger(__name__)


class TaskFailed(Exception):
    pass


# --- plan -------------------------------------------------------------------------

def plan(duration: float, fps: float, gop: int) -> List[Tuple[int, float, int]]:
    """[(index, start_seconds, frames)]: chunks of a whole number of GOPs."""
    per_chunk = max(gop, int(round(config.CPU_CHUNK_SECONDS * fps / gop)) * gop)
    total = int(math.ceil(duration * fps))
    chunks, frame = [], 0
    while frame < total:
        n = min(per_chunk, total - frame)
        if chunks and n < gop:              # a sliver at the end joins the previous chunk
            i, start, prev = chunks.pop()
            chunks.append((i, start, prev + n))
        else:
            chunks.append((len(chunks), frame / fps, n))
        frame += n
    return chunks


def workers() -> Tuple[int, int]:
    """(parallel encoders, threads per encoder) for one job."""
    budget = max(1, (config.CPU_THREADS or os.cpu_count() or 1) // max(1, config.CPU_JOBS))
    threads = max(1, min(config.CPU_CHUNK_THREADS, budget))
    return max(1, budget // threads), threads


# --- commands -----------------------------------------------------------------------

def _rate(r: Rendition) -> List[str]:
    """Two-pass / chunked rate control: average = ladder bitrate, peaks up to CPU_PEAK_RATIO x."""
    peak = int(r.vbr * config.CPU_PEAK_RATIO)
    return ["-b:v", "%sk" % r.vbr, "-maxrate", "%sk" % peak, "-bufsize", "%sk" % (peak * 2)]


def task_command(job: Job, r: Rendition, start: float, frames: int, deint: str, threads: int,
                 passno: Optional[int], passlog: Path, out: Optional[Path]) -> List[str]:
    vfilter = "%sscale=w=%s:h=%s:flags=bicubic,format=yuv420p" % (deint, r.width, r.height)
    args = [config.FFMPEG, "-y", "-v", "error", "-threads", "2",
            "-ss", "%.6f" % start, "-i", job.video_url,              # frame-exact: decode from source
            "-map", "0:v:0", "-an", "-sn", "-dn", "-frames:v", str(frames),
            "-filter:v", vfilter, "-r", job.fps,
            "-c:v", "libx264", "-preset", config.CPU_PRESET, "-threads", str(threads),
            "-g", str(job.gop), "-keyint_min", str(job.gop), "-sc_threshold", "0",
            "-profile:v", r.vprofile, "-level:v", r.vlevel, "-aspect", job.ratio] + _rate(r)
    if passno:
        args += ["-pass", str(passno), "-passlogfile", str(passlog)]
    args += ["-f", "null", os.devnull] if out is None else ["-f", "matroska", str(out)]
    return args


def audio_command(job: Job, abr: int, out: Path) -> List[str]:
    return [config.FFMPEG, "-y", "-v", "error", "-i", job.video_url, "-map", "0:a?", "-vn", "-sn", "-dn",
            "-c:a", "aac", "-af", "aresample=async=1000", "-b:a", "%sk" % abr, "-ar", "48000", "-ac", "2",
            "-f", "mp4", str(out)]


def join_command(job: Job, r: Rendition, concat_list: Path, audio: Optional[Path]) -> List[str]:
    args = [config.FFMPEG, "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(concat_list)]
    if audio:
        args += ["-i", str(audio)]
    args += ["-map", "0:v:0", "-c:v", "copy"]
    if audio:
        args += ["-map", "1:a", "-c:a", "copy"]
    return args + ["-aspect", job.ratio, *METADATA, "-movflags", "+faststart", "-f", "mp4",
                   job.rendition_mp4(r.vbr)]


# --- running --------------------------------------------------------------------------

def _last_progress(path: Path) -> dict:
    """The newest block of an ffmpeg -progress file: frame, fps, speed, out_time_us ..."""
    try:
        with open(path, "rb") as f:
            f.seek(0, 2)
            f.seek(max(0, f.tell() - 1024))
            text = f.read().decode(errors="replace")
    except OSError:
        return {}
    block = text.rsplit("progress=", 1)[0] if text.rstrip().endswith(("continue", "end")) else text
    values = {}
    for line in block.splitlines()[-14:]:
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip()
    return values


def _num(value, default=0.0) -> float:
    try:
        return float(str(value).rstrip("x"))
    except (TypeError, ValueError):
        return default


def _clock_time(seconds: float) -> str:
    seconds = int(max(0, seconds))
    return "%dm%02ds" % (seconds // 60, seconds % 60) if seconds >= 60 else "%ds" % seconds


class _Runner:
    """Runs ffmpeg commands from many threads; stops everything once one fails.

    Writes a running summary to FFMPEG_LOG_DIR/<entryid>.log (the log the dashboard
    shows): the plan, one line per finished task with its fps and speed, and every
    STATUS_EVERY seconds the tasks running now, overall progress and an ETA."""

    STATUS_EVERY = 10

    def __init__(self, entryid: str, work: Path):
        self.entryid, self.work = entryid, work
        self.failed = threading.Event()
        self.lock = threading.Lock()
        self.procs: set = set()
        self.running: dict = {}            # task name -> (started, progress file)
        self.done = 0
        self.total = 0
        self.started = time.time()
        self.progress_file = config.FFMPEG_LOG_DIR / ("%s.chunks" % entryid)
        self.summary = config.FFMPEG_LOG_DIR / ("%s.log" % entryid)
        self.stop_status = threading.Event()

    def write(self, line: str, new: bool = False) -> None:
        """Add a '# ' line to the summary log (skipped by the error finder, blue on the dashboard)."""
        stamp = datetime.now().strftime("%H:%M:%S")
        try:
            with self.lock, open(self.summary, "w" if new else "a") as f:
                f.write("# %s  %s\n" % (stamp, line))
        except OSError:
            pass

    def status_loop(self) -> None:
        while not self.stop_status.wait(self.STATUS_EVERY):
            with self.lock:
                running = dict(self.running)
                done, total = self.done, self.total
            parts, fps_sum = [], 0.0
            for name, (_, prog) in sorted(running.items()):
                p = _last_progress(prog)
                fps = _num(p.get("fps"))
                fps_sum += fps
                speed = p.get("speed", "").strip()
                parts.append("%s frame %s, %.0f fps%s" % (name, p.get("frame", "0"), fps,
                                                          ", %s" % speed if speed and speed != "N/A" else ""))
            elapsed = time.time() - self.started
            eta = " · ETA %s" % _clock_time(elapsed / done * (total - done)) if done else ""
            self.write("progress %d/%d tasks · %s elapsed%s · %d running, %.0f fps total%s"
                       % (done, total, _clock_time(elapsed), eta, len(running), fps_sum,
                          (": " + "; ".join(parts)) if parts else ""))

    def run(self, args: List[str], logname: str) -> None:
        if self.failed.is_set():
            raise TaskFailed("cancelled")
        logfile = self.work / "logs" / ("%s.log" % logname)
        prog = self.work / "logs" / ("%s.progress" % logname)
        env = dict(os.environ, FFREPORT="file=%s:level=32" % logfile)
        args = [args[0], "-progress", str(prog), "-nostats"] + list(args[1:])   # live fps / speed
        started = time.time()
        p = subprocess.Popen(args, env=env, stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        with self.lock:
            self.procs.add(p)
            self.running[logname] = (started, prog)
        try:
            code = p.wait()
        finally:
            with self.lock:
                self.procs.discard(p)
                self.running.pop(logname, None)
        if code == 0:
            took = time.time() - started
            last = _last_progress(prog)
            frames = int(_num(last.get("frame")))
            media_s = _num(last.get("out_time_us")) / 1e6
            rate = last.get("bitrate", "")
            self.write("done %-18s %6.1fs  %s%s  %.1fx realtime%s" % (
                logname, took, "%d frames, %.0f fps" % (frames, frames / took) if frames and took else "",
                "" if frames else "%.1fs of media" % media_s,
                media_s / took if took else 0, ", %s" % rate if rate and rate != "N/A" else ""))
        if code != 0 and not self.failed.is_set():
            self.failed.set()
            self._report_failure(logfile, logname)
            self.stop_all()
            raise TaskFailed("%s exited %s" % (logname, code))
        if code != 0:
            raise TaskFailed("cancelled")

    def _report_failure(self, logfile: Path, logname: str) -> None:
        """The dashboard and error capture read FFMPEG_LOG_DIR/<entryid>.log."""
        try:
            text = logfile.read_text(errors="replace") if logfile.exists() else ""
            with self.lock, open(self.summary, "a") as f:     # the summary stays above the failure
                f.write("chunked encode task %s failed\n%s" % (logname, text))
        except OSError:
            pass
        log.error("%s: chunk task %s failed (see %s)", self.entryid, logname, logfile)

    def stop_all(self) -> None:
        with self.lock:
            for p in list(self.procs):
                if p.poll() is None:
                    p.terminate()

    def tick(self) -> None:
        with self.lock:
            self.done += 1
            text = "%d %d\n" % (self.done, self.total)
        try:
            self.progress_file.write_text(text)
        except OSError:
            pass


def encode(job: Job, info: Optional[dict]) -> bool:
    """Write <dest>/mp4/<entryid>_<vbr>.mp4 for every rendition. True on success."""
    entryid = job.entryid
    try:
        fps = float(job.fps)
        duration = float(media.duration(job.video_url))
    except ValueError:
        log.error("%s: chunked mode needs fps and duration (fps=%r)", entryid, job.fps)
        return False

    chunks = plan(duration, fps, job.gop)
    parallel, threads = workers()
    deint = "yadif=mode=0:deint=interlaced," if needs_deinterlace(info) else ""
    two_pass = config.CPU_TWO_PASS
    # chunk work files always on local disk, never on an S3 mount (thousands of small files)
    work = config.LOCAL_WORK_DIR / entryid / "chunks"
    shutil.rmtree(work, ignore_errors=True)
    (work / "logs").mkdir(parents=True)
    config.FFMPEG_LOG_DIR.mkdir(parents=True, exist_ok=True)

    runner = _Runner(entryid, work)
    has_audio = bool(media.streams(info, "audio")) and not job.separate_audio
    abrs = sorted({r.abr for r in job.renditions}) if has_audio else []
    # biggest renditions first, so the slowest tasks don't start last
    tasks = [(r, c) for r in sorted(job.renditions, key=lambda r: -r.width * r.height) for c in chunks]
    runner.total = len(tasks) + len(abrs) + len(job.renditions)
    runner.progress_file.write_text("0 %d\n" % runner.total)
    runner.write("chunked %s: %d chunks x %d renditions = %d video tasks%s, %d encoders x %d threads, %.0fs chunks,"
                 " source %.1fs at %s fps" % ("two-pass" if two_pass else "one-pass", len(chunks), len(job.renditions),
                 len(tasks), " (each pass 1 + pass 2)" if two_pass else "", parallel, threads,
                 config.CPU_CHUNK_SECONDS, duration, job.fps), new=True)
    status = threading.Thread(target=runner.status_loop, daemon=True)
    status.start()
    log.info("%s: chunked %s, %d chunks x %d renditions = %d tasks, %d encoders x %d threads, %.0fs chunks",
             entryid, "two-pass" if two_pass else "one-pass", len(chunks), len(job.renditions), len(tasks),
             parallel, threads, chunks[0][2] / fps)
    t0 = time.time()

    def video_task(r: Rendition, chunk: Tuple[int, float, int]) -> None:
        i, start, frames = chunk
        name = "%s_c%05d" % (r.vbr, i)
        out = work / str(r.vbr) / ("%05d.mkv" % i)
        out.parent.mkdir(exist_ok=True)
        passlog = work / name
        if two_pass:
            runner.run(task_command(job, r, start, frames, deint, threads, 1, passlog, None), name + "_p1")
            runner.run(task_command(job, r, start, frames, deint, threads, 2, passlog, out), name + "_p2")
        else:
            runner.run(task_command(job, r, start, frames, deint, threads, None, passlog, out), name)
        runner.tick()

    def audio_task(abr: int) -> None:
        runner.run(audio_command(job, abr, work / ("audio_%d.m4a" % abr)), "audio_%d" % abr)
        runner.tick()

    try:
        with ThreadPoolExecutor(max_workers=parallel) as pool:
            futures = [pool.submit(audio_task, a) for a in abrs]
            futures += [pool.submit(video_task, r, c) for r, c in tasks]
            done, pending = wait(futures, return_when=FIRST_EXCEPTION)
            for f in pending:
                f.cancel()
            for f in done:
                if f.exception():
                    raise f.exception()

        for r in job.renditions:
            concat = work / ("concat_%s.txt" % r.vbr)
            concat.write_text("".join("file '%s'\n" % (work / str(r.vbr) / ("%05d.mkv" % i))
                                      for i, _, _ in chunks))
            audio = work / ("audio_%d.m4a" % r.abr) if has_audio else None
            runner.run(join_command(job, r, concat, audio), "join_%s" % r.vbr)
            runner.tick()
    except TaskFailed as e:
        log.error("%s: chunked encode failed: %s", entryid, e)
        return False
    finally:
        runner.stop_status.set()
        runner.stop_all()
        if not config.CPU_CHUNK_KEEP:
            shutil.rmtree(work, ignore_errors=True)

    took = time.time() - t0
    runner.write("chunked encode done in %s: %.1fs of video x %d renditions, %.2fx realtime overall"
                 % (_clock_time(took), duration, len(job.renditions), duration / took if took else 0))
    log.info("%s: chunked encode done in %.0fs", entryid, took)
    return True
