"""The job JSON (json/<entryid>.json) as a typed object.

Field names in the JSON (thumbUrl, srtPath, audioPath, audioDefualt ...) are
the CMS contract and are kept exactly, typos included.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional, Tuple

import config

BLANK = (None, "", "null", "None")

LANGUAGE_NAMES = {
    "en": "English", "hi": "Hindi", "ml": "Malayalam", "ta": "Tamil", "fr": "French",
    "de": "German", "es": "Spanish", "gu": "Gujarati", "mr": "Marathi", "bn": "Bengali",
    "as": "Assamese", "te": "Telugu", "kn": "Kannada", "pa": "Punjabi", "ur": "Urdu", "or": "Odia",
}


# ffprobe reports ISO 639-2 tags ("eng"); playlists use the 2-letter code ("en")
ISO639_2_TO_1 = {
    "eng": "en", "hin": "hi", "mal": "ml", "tam": "ta", "fra": "fr", "fre": "fr", "deu": "de",
    "ger": "de", "spa": "es", "guj": "gu", "mar": "mr", "ben": "bn", "asm": "as", "tel": "te",
    "kan": "kn", "pan": "pa", "urd": "ur", "ori": "or",
}


def language_name(code: str) -> str:
    return LANGUAGE_NAMES.get(code, code)


def normalize_language(tag) -> str:
    """'eng' / 'en' / 'EN' -> 'en'; unknown or 'und' -> ''."""
    tag = str(tag or "").strip().lower()
    if not tag or tag in ("und", "unk", "mis", "zxx"):
        return ""
    return ISO639_2_TO_1.get(tag, tag if len(tag) == 2 else "")


def is_blank(value) -> bool:
    return value in BLANK


def parse_tracks(value) -> List[Tuple[str, str]]:
    """'en:/a/en.aac|hi:/a/hi.aac' -> [('en', '/a/en.aac'), ('hi', '/a/hi.aac')]"""
    if is_blank(value):
        return []
    tracks = []
    for part in str(value).split("|"):
        code, sep, path = part.partition(":")
        if sep and path.strip():
            tracks.append((code.replace(" ", ""), path.strip()))
    return tracks


@dataclass
class Rendition:
    vbr: int
    abr: int
    width: int
    height: int
    vprofile: str
    vlevel: str

    @classmethod
    def from_json(cls, d: dict) -> "Rendition":
        return cls(vbr=int(d["vbr"]), abr=int(d["abr"]), width=int(d["width"]), height=int(d["height"]),
                   vprofile=str(d["vprofile"]), vlevel=str(d["vlevel"]))


@dataclass
class Job:
    raw: dict
    entryid: str
    video_url: str
    dest_path: str
    created_at: str
    name: str
    thumb_url: str
    thumb_path: str
    sprite_path: str
    codec_name: str
    pix_fmt: str
    fps: str
    ratio: str
    renditions: List[Rendition]
    subtitles: List[Tuple[str, str]] = field(default_factory=list)
    audio_tracks: List[Tuple[str, str]] = field(default_factory=list)
    default_audio: str = ""
    sprite_enabled: bool = False
    is_drm: bool = False
    is_aes: bool = False          # AES-128 HLS encryption (clear jobs only; DRM wins)
    publisher_id: str = ""
    # set by storage.start(): MP4 and HLS output go to this local folder first (S3 mounts)
    work_root: Optional[str] = None

    def profile_problem(self) -> str:
        """Why there are no renditions, from the job JSON's profile (for the error text)."""
        try:
            hls = self.raw["profile"][0]["hls"]
        except (KeyError, IndexError, TypeError):
            return "json/%s.json has no profile[0].hls list (keys: %s)" % (
                self.entryid, ", ".join(sorted(self.raw)) or "none")
        if not hls:
            return "json/%s.json has an empty profile[0].hls list: the CMS sent no renditions" % self.entryid
        lines = ["json/%s.json profile[0].hls has %d entr%s, none usable (an entry needs vbr, abr, width"
                 " and a height that isn't empty):" % (self.entryid, len(hls), "y" if len(hls) == 1 else "ies")]
        for h in hls[:10]:
            lines.append("  " + ", ".join("%s=%r" % (k, h.get(k)) for k in ("vbr", "abr", "width", "height")))
        return "\n".join(lines)

    @classmethod
    def from_json(cls, data: dict) -> "Job":
        try:
            hls = data["profile"][0]["hls"] or []
        except (KeyError, IndexError, TypeError):
            hls = []            # no renditions: the pipeline fails the job with profile_problem()
        renditions = [Rendition.from_json(h) for h in hls if isinstance(h, dict) and h.get("height") not in ("", None)]
        return cls(
            raw=data,
            entryid=str(data["entryid"]),
            video_url=str(data["video_url"]),
            dest_path=str(data["dest_path"]).rstrip("/"),
            created_at=str(data.get("created_at", "")),
            name=str(data.get("name", "")),
            thumb_url="" if is_blank(data.get("thumbUrl")) else str(data["thumbUrl"]),
            thumb_path=str(data.get("thumb_path", "")),
            sprite_path=str(data.get("sprite_path", "")),
            codec_name=str(data.get("codec_name", "")),
            pix_fmt=str(data.get("pix_fmt", "")),
            fps=str(data.get("fps", "")),
            ratio=str(data.get("ratio", "")),
            renditions=renditions,
            subtitles=parse_tracks(data.get("srtPath")),
            audio_tracks=parse_tracks(data.get("audioPath")),
            default_audio="" if is_blank(data.get("audioDefualt")) else str(data["audioDefualt"]),
            sprite_enabled=str(data.get("sprite_tag", "0")) == "1",
            is_drm=str(data.get("is_drm", "")) == "1",
            is_aes=str(data.get("is_aes", "")).lower() in ("1", "true"),
            publisher_id=str(data.get("publisherID") or ""),
        )

    # --- derived values -------------------------------------------------------
    @property
    def gop(self) -> int:
        """Keyframe every 2 seconds."""
        try:
            return int(round(2 * float(self.fps)))
        except ValueError:
            return 50

    @property
    def separate_audio(self) -> bool:
        """Audio comes as separate language files, not from the source video."""
        return bool(self.audio_tracks)

    @property
    def drm(self) -> dict:
        return self.raw.get("drm") or {}

    @property
    def has_drm_keys(self) -> bool:
        return bool(self.drm.get("key") and self.drm.get("kid"))

    @property
    def dest_mp4_dir(self) -> str:
        return "%s/mp4" % self.dest_path

    @property
    def dest_hls_dir(self) -> str:
        return "%s/hls/%s" % (self.dest_path, self.entryid)

    @property
    def mp4_dir(self) -> str:
        """Where this job writes its MP4s now: the destination, or the local work folder."""
        return "%s/mp4" % self.work_root if self.work_root else self.dest_mp4_dir

    @property
    def hls_dir(self) -> str:
        return "%s/hls/%s" % (self.work_root, self.entryid) if self.work_root else self.dest_hls_dir

    def rendition_mp4(self, vbr: int) -> str:
        return "%s/%s_%s.mp4" % (self.mp4_dir, self.entryid, vbr)

    @property
    def top_rendition(self) -> Optional[Rendition]:
        return max(self.renditions, key=lambda r: r.vbr) if self.renditions else None


def job_json_path(entryid: str) -> Path:
    return config.JSON_DIR / ("%s.json" % entryid)


def load_raw(entryid: str) -> dict:
    with open(job_json_path(entryid)) as f:
        return json.load(f)


def save_raw(entryid: str, data: dict, directory: Optional[Path] = None) -> None:
    directory = directory or config.JSON_DIR
    directory.mkdir(parents=True, exist_ok=True)
    with open(directory / ("%s.json" % entryid), "w") as f:
        json.dump(data, f)


def load_job(entryid: str) -> Job:
    return Job.from_json(load_raw(entryid))
