"""Shaka Packager: one command builder for clear HLS (TS) and DRM (fMP4 + cbcs).

Output layout under <dest_path>/hls/<entryid>/ is unchanged:
  <vbr>-N.ts | <vbr>-N.m4s (+ <vbr>-init.mp4), <vbr>.m3u8   video
  <lang|abr>-N.aac | .m4s, <lang|abr>.m3u8                  audio
  <lang>_N.vtt, sub_<lang>.m3u8                             subtitles
  a.m3u8                                                    master
"""
from __future__ import annotations

import logging
import subprocess
import time
from datetime import datetime
from pathlib import Path
from typing import List, Optional, Tuple

import config
import media
from job import Job, language_name, normalize_language

log = logging.getLogger(__name__)


def _descriptor(source: str, stream: str, name: str, job: Job, drm: bool, **extra) -> str:
    ext = ("m4s" if drm else "ts") if stream == "video" else ("m4s" if drm else "aac")
    parts = ["in=%s" % source, "stream=%s" % stream,
             "segment_template=%s/%s-$Number$.%s" % (job.hls_dir, name, ext)]
    if drm:
        parts.append("init_segment=%s/%s-init.mp4" % (job.hls_dir, name))
    parts.append("playlist_name=%s/%s.m3u8" % (job.hls_dir, name))
    parts += ["%s=%s" % kv for kv in extra.items()]
    if drm and job.has_drm_keys:
        parts.append("drm_label=CONTENT")
    return ",".join(parts)


def muxed_audio_language(job: Job, stream: dict) -> str:
    """Language of the audio muxed into the renditions: the CMS's audioDefualt first
    (many encoders tag every file 'eng'), else the file's own tag, else ''."""
    return normalize_language(job.default_audio) or normalize_language((stream.get("tags") or {}).get("language"))


def build_command(job: Job, drm: bool, subtitles: List[Tuple[str, Path]],
                  separate_audio: Optional[bool] = None) -> List[str]:
    if separate_audio is None:
        separate_audio = job.separate_audio
    # no --quiet: its INFO lines and "Packaging completed successfully." are the dashboard's packager log
    args = [config.PACKAGER_DRM if drm else config.PACKAGER]
    if config.PACKAGER_VERBOSE:
        args.append("--v=%d" % config.PACKAGER_VERBOSE)
    default_language = job.default_audio

    for r in job.renditions:
        args.append(_descriptor(job.rendition_mp4(r.vbr), "video", str(r.vbr), job, drm))

    if separate_audio:
        for code, path in job.audio_tracks:
            args.append(_descriptor(path, "audio", code, job, drm,
                                    lang=code, hls_group_id="audio", hls_name=language_name(code)))

    # Audio muxed into the renditions: package it once, from the highest-abr rendition.
    # It needs lang + hls_name, or Shaka names it "stream_0" in the player's audio menu.
    if job.renditions:
        best = max(job.renditions, key=lambda r: r.abr)
        source = job.rendition_mp4(best.vbr)
        audio = media.streams(media.probe(source), "audio")
        if audio:
            lang = muxed_audio_language(job, audio[0])
            label = {"lang": lang, "hls_name": language_name(lang)} if lang else {"hls_name": "Original"}
            if lang and not separate_audio:
                default_language = lang     # the only audio track: mark it DEFAULT=YES
            args.append(_descriptor(source, "audio", str(best.abr), job, drm, hls_group_id="audio", **label))

    for code, vtt in subtitles:
        args.append(",".join([
            "in=%s" % vtt, "stream=text",
            "segment_template=%s/%s_$Number$.vtt" % (job.hls_dir, code),
            "playlist_name=%s/sub_%s.m3u8" % (job.hls_dir, code),
            "lang=%s" % code, "hls_group_id=text", "hls_name=%s" % language_name(code)]))
    if subtitles:
        args.append("--default_text_language=en")

    if default_language:
        args.append("--default_language=%s" % default_language)
    args += ["--hls_master_playlist_output", "%s/a.m3u8" % job.hls_dir]

    if drm and job.has_drm_keys:
        d = job.drm
        keys = "label=CONTENT:key_id=%s:key=%s" % (d["kid"], d["key"])
        if d.get("iv"):
            keys += ":iv=%s" % d["iv"]
        args += ["--enable_raw_key_encryption", "--protection_scheme", "cbcs", "--keys", keys,
                 "--protection_systems", "Widevine,FairPlay", "--hls_key_uri", "skd://%s" % d["kid"],
                 "--clear_lead", "0"]
    return args


def _outputs(args: List[str]) -> str:
    """One line on what the packager wrote: playlists, segments, total size."""
    master = next((args[i + 1] for i, a in enumerate(args[:-1]) if a == "--hls_master_playlist_output"), None)
    if not master:
        return ""
    folder = Path(master).parent
    try:
        files = [f for f in folder.iterdir() if f.is_file()]
    except OSError:
        return "output folder %s not readable" % folder
    playlists = sum(1 for f in files if f.suffix == ".m3u8")
    segments = sum(1 for f in files if f.suffix in (".ts", ".m4s", ".mp4", ".vtt", ".aac"))
    size = sum(f.stat().st_size for f in files) / 1e6
    return "%s: %d playlists, %d segment files, %.1f MB" % (folder, playlists, segments, size)


def run(args: List[str], entryid: str) -> bool:
    """Run the packager. PACKAGING_LOG_DIR/<entryid>.log gets a header (command, with
    the DRM key hidden), the packager's own output, and a result line, so the
    dashboard always has something to show."""
    shown = subprocess.list2cmdline(
        [("label=CONTENT:key_id=***" if a.startswith("label=CONTENT:") else a) for a in args])
    log.info("packager: %s", shown)
    path = config.PACKAGING_LOG_DIR / ("%s.log" % entryid)
    started = time.time()
    try:
        config.PACKAGING_LOG_DIR.mkdir(parents=True, exist_ok=True)
        with open(path, "w") as out:
            out.write("# %s  packaging %s\n# %s\n" % (datetime.now().strftime("%Y-%m-%d %H:%M:%S"), entryid, shown))
            out.flush()
            try:
                code = subprocess.call(args, stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
            except OSError as e:
                out.write("Cannot start the packager %s: %s\n" % (args[0], e))
                log.error("Cannot run packager for %s: %s", entryid, e)
                return False
            took = time.time() - started
            out.write("# %s  exit code %s after %.1f s\n" % (datetime.now().strftime("%H:%M:%S"), code, took))
            if code == 0:
                summary = _outputs(args)
                if summary:
                    out.write("# %s\n" % summary)
    except OSError as e:                 # log folder not writable: run without a log file
        log.error("Cannot write %s (%s); running the packager without a log", path, e)
        try:
            code = subprocess.call(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
        except OSError as e2:
            log.error("Cannot run packager for %s: %s", entryid, e2)
            return False
    if code != 0:
        log.error("Packager exited %s for %s", code, entryid)
    return code == 0


def check_output(job: Job) -> Optional[str]:
    """None when the master playlist exists and lists at least one variant, else what is wrong."""
    master = Path(job.hls_dir) / "a.m3u8"
    try:
        text = master.read_text(errors="replace")
    except OSError as e:
        return "the packager exited 0 but wrote no master playlist %s (%s)" % (master, e.strerror or e)
    variants = text.count("#EXT-X-STREAM-INF")
    if not variants:
        return "the master playlist %s lists no video variants (#EXT-X-STREAM-INF)" % master
    return None


def package(job: Job, subtitles: List[Tuple[str, Path]], drm: Optional[bool] = None,
            separate_audio: Optional[bool] = None) -> bool:
    drm = job.is_drm if drm is None else drm
    log.info("%s: packaging (%s)", job.entryid, "DRM" if drm else "clear")
    if not job.renditions:
        # the packager exits 0 with no inputs and writes nothing: never report that as packaged
        _write_log(job.entryid, "No renditions to package: %s" % job.profile_problem())
        log.error("%s: no renditions to package", job.entryid)
        return False
    aes_wanted = job.is_aes and not drm
    if job.is_aes and drm:
        log.warning("%s: is_aes and is_drm both set: DRM used, no AES-128", job.entryid)
    if aes_wanted and not (config.AES_KEY_URI or config.AES_KEY_IN_HLS):
        _write_log(job.entryid, "AES-128 asked (is_aes) but neither AES_KEY_URI nor AES_KEY_IN_HLS is set in .env")
        log.error("%s: is_aes but AES_KEY_URI not set", job.entryid)
        return False
    if not run(build_command(job, drm, subtitles, separate_audio), job.entryid):
        return False
    problem = check_output(job)
    if problem:
        _write_log(job.entryid, problem, append=True)
        log.error("%s: %s", job.entryid, problem)
        return False
    if aes_wanted:
        import aes
        count, problems = aes.encrypt_output(job, job.publisher_id)
        if problems:
            _write_log(job.entryid, "AES-128 encryption failed:\n" + "\n".join(problems), append=True)
            log.error("%s: AES-128 encryption failed: %s", job.entryid, problems[0])
            return False
        _write_log(job.entryid, "# AES-128: %d segments encrypted, key URI %s"
                   % (count, aes.key_uri(job.entryid, job.publisher_id)), append=True)
    return True


def _write_log(entryid: str, line: str, append: bool = False) -> None:
    """Add a line to the job's packager log (shown on the dashboard)."""
    try:
        config.PACKAGING_LOG_DIR.mkdir(parents=True, exist_ok=True)
        with open(config.PACKAGING_LOG_DIR / ("%s.log" % entryid), "a" if append else "w") as out:
            out.write(line + "\n")
    except OSError:
        pass
