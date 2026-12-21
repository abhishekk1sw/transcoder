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
    args = [config.PACKAGER_DRM if drm else config.PACKAGER, "--quiet"]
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


def run(args: List[str], entryid: str) -> bool:
    """Run the packager; its output goes to PACKAGING_LOG_DIR/<entryid>.log."""
    # don't log the DRM key
    shown = [("label=CONTENT:key_id=***" if a.startswith("label=CONTENT:") else a) for a in args]
    log.info("packager: %s", subprocess.list2cmdline(shown))
    try:
        config.PACKAGING_LOG_DIR.mkdir(parents=True, exist_ok=True)
        with open(config.PACKAGING_LOG_DIR / ("%s.log" % entryid), "w") as out:
            code = subprocess.call(args, stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
    except OSError as e:
        log.error("Cannot run packager for %s: %s", entryid, e)
        return False
    if code != 0:
        log.error("Packager exited %s for %s", code, entryid)
    return code == 0


def package(job: Job, subtitles: List[Tuple[str, Path]], drm: Optional[bool] = None,
            separate_audio: Optional[bool] = None) -> bool:
    drm = job.is_drm if drm is None else drm
    log.info("%s: packaging (%s)", job.entryid, "DRM" if drm else "clear")
    return run(build_command(job, drm, subtitles, separate_audio), job.entryid)
