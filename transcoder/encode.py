"""ffmpeg command builders (GPU / CPU) and runner.

Both builders produce the same outputs: one ffmpeg run, source decoded once,
<dest_path>/mp4/<entryid>_<vbr>.mp4 per rendition, keyframes every 2 s.
Commands are argument lists (no shell), so paths with spaces are safe.
"""
from __future__ import annotations

import logging
import os
import subprocess
import time
from typing import List, Optional, Tuple

import config
from job import Job, Rendition

log = logging.getLogger(__name__)

METADATA = ["-metadata", "service_provider=pmsl", "-metadata", "service_name=pmsl"]


def gpu_input_format(codec_name: str, pix_fmt: str) -> Optional[str]:
    """Sources NVDEC (cuvid) can decode; anything else goes to the CPU queue."""
    if pix_fmt != "yuv420p":
        return None
    return {"h264": "h264", "mpeg2video": "mpeg2"}.get(codec_name)


def _audio_args(job: Job, r: Rendition) -> List[str]:
    if job.separate_audio:      # language tracks are packaged from their own files
        return []
    return ["-map", "0:a?", "-c:a", "aac", "-af", "aresample=async=1000",
            "-b:a", "%sk" % r.abr, "-ar", "48000", "-ac", "2"]


def gpu_command(job: Job, gpu: int, input_format: str, encoder: str = "h264_nvenc") -> List[str]:
    args = [config.FFMPEG, "-y", "-v", "quiet",
            "-hwaccel_device", str(gpu), "-hwaccel", "cuvid", "-c:v", "%s_cuvid" % input_format,
            "-drop_second_field", "1", "-threads", "16", "-async", "1", "-vsync", "1",
            "-i", job.video_url]
    for r in job.renditions:
        args += ["-map", "0:v:0", "-c:v", encoder, "-r", job.fps, "-g", str(job.gop),
                 "-filter:v", "scale_npp=w=%s:h=%s" % (r.width, r.height), "-aspect", job.ratio,
                 "-b:v", "%sk" % r.vbr, "-minrate", "%sk" % r.vbr, "-maxrate", "%sk" % r.vbr,
                 "-bufsize", "%sk" % (r.vbr * 3),
                 "-rc", "vbr_hq", "-forced-idr", "0", "-b_adapt", "1", "-spatial-aq", "1",
                 "-nonref_p", "1", "-strict_gop", "1", "-aq-strength", "15", "-no-scenecut", "1",
                 "-flags", "+global_header", *METADATA, "-flush_packets", "0",
                 "-preset", "slow", "-vprofile", r.vprofile, "-level", r.vlevel]
        args += _audio_args(job, r)
        args += ["-y", job.rendition_mp4(r.vbr)]
    return args


INTERLACED = ("tt", "bb", "tb", "bt")


def needs_deinterlace(info: Optional[dict]) -> bool:
    """Only interlaced sources pay for yadif."""
    videos = [st for st in (info or {}).get("streams", []) if st.get("codec_type") == "video"]
    return bool(videos) and videos[0].get("field_order") in INTERLACED


def cpu_mode() -> str:
    mode = config.CPU_MODE.lower()
    if mode in ("single", "parallel", "chunked"):
        return mode
    return "parallel" if (os.cpu_count() or 1) >= 16 else "single"


def _cpu_budget() -> int:
    total = config.CPU_THREADS or os.cpu_count() or 1
    return max(1, total // max(1, config.CPU_JOBS))


def _x264_args(job: Job, r: Rendition, threads: int) -> List[str]:
    if config.CPU_CRF > 0:      # capped CRF: quality-driven, never above the ladder bitrate
        rate = ["-crf", str(config.CPU_CRF), "-maxrate", "%sk" % r.vbr, "-bufsize", "%sk" % (r.vbr * 2)]
    else:
        rate = ["-b:v", "%sk" % r.vbr, "-maxrate", "%sk" % r.vbr, "-bufsize", "%sk" % (r.vbr * 3)]
    return (["-c:v", "libx264", "-preset", config.CPU_PRESET, "-threads", str(threads),
             "-r", job.fps, "-g", str(job.gop), "-keyint_min", str(job.gop), "-sc_threshold", "0",
             "-aspect", job.ratio] + rate +
            ["-profile:v", r.vprofile, "-level:v", r.vlevel,
             "-flags", "+global_header", *METADATA, "-movflags", "+faststart"])


def _scale(r: Rendition) -> str:
    # format=yuv420p handles 10-bit / 4:2:2 sources; swscale does it in the same pass
    return "scale=w=%s:h=%s:flags=bicubic,format=yuv420p" % (r.width, r.height)


def cpu_commands(job: Job, info: Optional[dict] = None) -> List[Tuple[str, List[str]]]:
    """libx264 commands as (label, args). Same outputs as the GPU path.

    single:   one ffmpeg, decode + deinterlace once, split to every rendition
    parallel: one ffmpeg per rendition running at the same time; cores are
              shared out by pixel count so the 1080p encode gets the most
    """
    deint = "yadif=mode=0:deint=interlaced," if needs_deinterlace(info) else ""
    output = lambda r: _audio_args(job, r) + ["-f", "mp4", "-y", job.rendition_mp4(r.vbr)]
    renditions = job.renditions

    if cpu_mode() == "single":
        labels = ["[s%d]" % i for i in range(len(renditions))]
        graph = ["[0:v:0]%ssplit=%d%s" % (deint, len(renditions), "".join(labels))]
        outputs = []
        for i, r in enumerate(renditions):
            graph.append("[s%d]%s[v%d]" % (i, _scale(r), i))
            outputs += ["-map", "[v%d]" % i] + _x264_args(job, r, 0) + output(r)
        args = [config.FFMPEG, "-y", "-v", "quiet", "-threads", "0", "-async", "1", "-vsync", "1",
                "-i", job.video_url, "-filter_complex", ";".join(graph)] + outputs
        return [("", args)]

    budget = _cpu_budget()
    pixels = [r.width * r.height for r in renditions]
    decode_threads = max(1, min(4, budget // max(1, len(renditions))))
    commands = []
    for r, px in zip(renditions, pixels):
        threads = max(1, round(budget * px / sum(pixels)))
        args = ([config.FFMPEG, "-y", "-v", "quiet", "-threads", str(decode_threads),
                 "-async", "1", "-vsync", "1", "-i", job.video_url,
                 "-map", "0:v:0", "-filter:v", deint + _scale(r)]
                + _x264_args(job, r, threads) + output(r))
        commands.append((str(r.vbr), args))
    return commands


def prepare_output_dirs(job: Job) -> None:
    os.makedirs(job.mp4_dir, exist_ok=True)
    os.makedirs(job.hls_dir, exist_ok=True)


def run_ffmpeg(args: List[str], entryid: str) -> bool:
    return run_ffmpeg_many([("", args)], entryid)


def run_ffmpeg_many(commands: List[Tuple[str, List[str]]], entryid: str) -> bool:
    """Run ffmpeg commands at the same time. Reports go to
    FFMPEG_LOG_DIR/<entryid>[_<label>].log. If one fails the rest are stopped."""
    config.FFMPEG_LOG_DIR.mkdir(parents=True, exist_ok=True)
    procs = []
    for label, args in commands:
        name = "%s_%s" % (entryid, label) if label else entryid
        env = dict(os.environ, FFREPORT="file=%s/%s.log:level=36" % (config.FFMPEG_LOG_DIR, name))
        log.info("ffmpeg%s: %s", " [%s]" % label if label else "", subprocess.list2cmdline(args))
        procs.append((name, subprocess.Popen(args, env=env, stdin=subprocess.DEVNULL,
                                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)))
    ok = True
    pending = list(procs)
    while pending:
        for name, p in pending[:]:
            code = p.poll()
            if code is None:
                continue
            pending.remove((name, p))
            if code != 0:
                log.error("ffmpeg exited %s for %s (see %s/%s.log)", code, name, config.FFMPEG_LOG_DIR, name)
                if ok:
                    for _, other in pending:
                        other.terminate()
                ok = False
        if pending:
            time.sleep(0.5)
    return ok
