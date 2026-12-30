"""Central configuration.

Every setting can be overridden with an environment variable or a line in
`<BASE_DIR>/.env`. Secrets (DB password, DRM keys, tokens) live only there,
never in code.
"""
from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(os.environ.get("TRANSCODER_HOME", Path(__file__).resolve().parent))


def _load_dotenv(path: Path) -> None:
    if not path.is_file():
        return
    for raw in path.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip()
        if value[:1] in ("'", '"') and value[1:].find(value[0]) != -1:
            value = value[1:1 + value[1:].find(value[0])]        # quoted: keep as-is, '#' allowed
        else:
            value = value.split(" #", 1)[0].split("\t#", 1)[0].strip()   # drop inline comment
        os.environ.setdefault(key.strip(), value)


_load_dotenv(BASE_DIR / ".env")


def _str(name: str, default: str) -> str:
    return os.environ.get(name, default)


def _bad(name: str, value, kind: str):
    raise SystemExit("config: %s=%r in .env is not %s" % (name, value, kind))


def _int(name: str, default: int) -> int:
    value = os.environ.get(name)
    if value is None or not value.strip():
        return default
    try:
        return int(value.strip())
    except ValueError:
        _bad(name, value, "a whole number")


def _bool(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in ("1", "true", "yes", "on")


def _int_list(name: str, default: list) -> list:
    value = os.environ.get(name)
    if value is None or not value.strip():
        return default
    try:
        return [int(x) for x in value.split(",") if x.strip()]
    except ValueError:
        _bad(name, value, "a comma-separated list of numbers, e.g. 0,1")


def _path(name: str, default) -> Path:
    return Path(os.environ.get(name, str(default)))


# --- Database -----------------------------------------------------------------
DB_HOST = _str("DB_HOST", "127.0.0.1")
DB_USER = _str("DB_USER", "root")
DB_PASSWORD = _str("DB_PASSWORD", "")
DB_NAME = _str("DB_NAME", "transcoder_db")

# --- Binaries -----------------------------------------------------------------
FFMPEG = _str("FFMPEG", "/usr/local/AV/bin/ffmpeg")
FFPROBE = _str("FFPROBE", "/usr/local/AV/bin/ffprobe")
PACKAGER = _str("PACKAGER", str(BASE_DIR / "packager-linux-2.4.3"))        # clear HLS (TS)
PACKAGER_DRM = _str("PACKAGER_DRM", "/root/packager-linux-2.6.1")          # fMP4 + DRM

# --- Paths --------------------------------------------------------------------
JSON_DIR = _path("JSON_DIR", BASE_DIR / "json")                  # job JSON written by /add
BACKUP_JSON_DIR = _path("BACKUP_JSON_DIR", BASE_DIR / "backup_json")
FFMPEG_LOG_DIR = _path("FFMPEG_LOG_DIR", BASE_DIR / "log")       # FFREPORT per entryid
PACKAGING_LOG_DIR = _path("PACKAGING_LOG_DIR", "/var/www/html/packaging_logs")
# Output on an S3 / FUSE mount: write MP4s and HLS to LOCAL_WORK_DIR, then copy them over.
# auto = only when dest_path is on a FUSE mount; always; never.
STAGE_OUTPUT = _str("STAGE_OUTPUT", "auto").lower()
LOCAL_WORK_DIR = _path("LOCAL_WORK_DIR", BASE_DIR / "work")
# Staged jobs: hand the upload to upload_manager.py (status 50 -> 51 -> 2) so the CPU / GPU
# slot is free for the next file while it copies. false = upload inside the transcode job.
DEFER_UPLOAD = _bool("DEFER_UPLOAD", True)
UPLOAD_JOBS = _int("UPLOAD_JOBS", 2)                 # uploads at the same time
if STAGE_OUTPUT not in ("auto", "always", "never"):
    _bad("STAGE_OUTPUT", STAGE_OUTPUT, "auto, always or never")
# AES-128 HLS encryption for jobs with "is_aes": 1. Key URL put in the playlists:
# {entryid} and {publisherID} are filled in, e.g. https://api.example.com/hls-keys/{entryid}.key
AES_KEY_URI = _str("AES_KEY_URI", "")
AES_KEY_DIR = _path("AES_KEY_DIR", BASE_DIR / "keys")      # <entryid>.key / .iv, mode 600
# Also put the key file in the HLS folder next to the .m3u8 files (name below, {entryid} filled in).
# With AES_KEY_URI empty, the playlists then point at that file by its relative name.
AES_KEY_IN_HLS = _bool("AES_KEY_IN_HLS", False)
AES_KEY_FILE_NAME = _str("AES_KEY_FILE_NAME", "{entryid}.key")
PACKAGER_VERBOSE = _int("PACKAGER_VERBOSE", 0)   # 0 = INFO lines only; 1-2 = more detail in the packager log
SUBTITLE_DIR = _path("SUBTITLE_DIR", "/tmp")                     # converted .vtt files
SERVER_CONFIG = _path("SERVER_CONFIG", BASE_DIR / "server_config.yaml")
JOB_ENTRY_CSV = _path("JOB_ENTRY_CSV", BASE_DIR / "job_entry.csv")
JOB_ENTRY_REPACKAGE_CSV = _path("JOB_ENTRY_REPACKAGE_CSV", BASE_DIR / "job_entry_repackage.csv")
STREAM_INFO_CSV = _path("STREAM_INFO_CSV", BASE_DIR / "stream_info.csv")
# catchup.py deletes "<entryid>*" from here after packaging succeeds
CATCHUP_SOURCE_DIR = _path("CATCHUP_SOURCE_DIR", "/opt/video/data/amritatv_ott615/bulk_video/dest/mp4")

# --- API server ---------------------------------------------------------------
# Dashboard API (/api/*): requests must send header X-API-Token with this value.
# Empty = no check (only OK on a private network).
API_TOKEN = _str("API_TOKEN", "")
DISK_PATHS = [p for p in _str("DISK_PATHS", "/").split(",") if p.strip()]   # shown on the dashboard
SERVER_HOST = _str("SERVER_HOST", "0.0.0.0")
SERVER_PORT = _int("SERVER_PORT", 8000)
# VOD entry ids (second part longer than 1 char) are accepted at these
# resolutions (width * height): 1080p, 576p, 720p, 1080x1080, 2160p
VOD_ALLOWED_PIXELS = _int_list("VOD_ALLOWED_PIXELS", [2073600, 414720, 921600, 1166400, 8294400])

# --- Transcode limit -----------------------------------------------------------
# Max files transcoding at the same time, GPU + CPU together (0 = no shared limit).
# When reached, workers wait and log "Max file limit reached".
MAX_TRANSCODE_FILES = _int("MAX_TRANSCODE_FILES", 4)
LIMIT_LOG_EVERY = _int("LIMIT_LOG_EVERY", 300)       # seconds between repeat "limit reached" logs

# --- GPU workers --------------------------------------------------------------
GPUS = _int_list("GPUS", [0])
GPU_JOBS_PER_GPU = _int("GPU_JOBS_PER_GPU", 5)
GPU_USAGE_LIMIT = _int("GPU_USAGE_LIMIT", 70)       # % mem / enc / dec before a GPU counts as busy

# --- CPU workers --------------------------------------------------------------
CPU_JOBS = _int("CPU_JOBS", 1)                       # each job already uses every core
CPU_PRESET = _str("CPU_PRESET", "medium")
# single   = one ffmpeg: decode + deinterlace once, split to every rendition
# parallel = one ffmpeg per rendition at the same time, cores shared by resolution
# chunked  = video cut into ~CPU_CHUNK_SECONDS chunks, every chunk x rendition encoded in
#            parallel (two-pass when CPU_TWO_PASS), then joined: best on many cores
# auto     = parallel on 16+ cores, single below that (never picks chunked)
CPU_MODE = _str("CPU_MODE", "auto")
CPU_TWO_PASS = _bool("CPU_TWO_PASS", True)          # two-pass x264 in every CPU mode (not with CPU_CRF)
CPU_CHUNK_SECONDS = _int("CPU_CHUNK_SECONDS", 60)   # rounded to a whole number of GOPs
CPU_CHUNK_THREADS = _int("CPU_CHUNK_THREADS", 4)    # x264 threads per chunk encoder
CPU_PEAK_RATIO = float(os.environ.get("CPU_PEAK_RATIO", "1.5"))   # chunked: maxrate = bitrate x this
CPU_CHUNK_KEEP = _bool("CPU_CHUNK_KEEP", False)     # keep .chunks_<entryid>/ work files (debugging)
CPU_THREADS = _int("CPU_THREADS", 0)                 # cores to use, 0 = all
# 0 = constant bitrate ladder (vbr from the profile).
# 18-23 = capped CRF: same max bitrate, better quality per bit, smaller files on easy scenes.
CPU_CRF = _int("CPU_CRF", 0)
FORCE_CPU = _bool("FORCE_CPU", False)                # route every transcode job to the CPU queue

# --- Webhook ------------------------------------------------------------------
# The webhook itself (URL, secret, events, delete after delivery) is set on the
# dashboard's Settings page and stored in SETTINGS_FILE, not here.
SETTINGS_FILE = _path("SETTINGS_FILE", BASE_DIR / "settings.json")
WEBHOOK_POLL = _int("WEBHOOK_POLL", 5)               # seconds between delivery checks
# Failed jobs (status 5 / 404) move from query_mgr to query_failed (and query_status) once
# the CMS has their webhook, or at once when no webhook is sent for them. webhook_sender.py does it.
MOVE_FAILED = _bool("MOVE_FAILED", True)

# --- Repackager / catchup -----------------------------------------------------
REPACK_JOBS = _int("REPACK_JOBS", 1)
CATCHUP_JOBS = _int("CATCHUP_JOBS", 1)

# --- Polling ------------------------------------------------------------------
IDLE_SLEEP = _int("IDLE_SLEEP", 120)                 # queue empty
BUSY_SLEEP = _int("BUSY_SLEEP", 10)                  # all slots in use
GPU_BUSY_SLEEP = _int("GPU_BUSY_SLEEP", 120)         # every GPU over the usage limit
ALOTTER_SLEEP = _int("ALOTTER_SLEEP", 10)
# On start, a manager puts its own "running" rows back to "queued": their
# ffmpeg processes died with the previous manager.
REQUEUE_STALE_ON_START = _bool("REQUEUE_STALE_ON_START", True)

# --- Sprites ------------------------------------------------------------------
SPRITE_WIDTH = _int("SPRITE_WIDTH", 200)
SPRITE_HEIGHT = _int("SPRITE_HEIGHT", 100)
SPRITE_COLUMNS = _int("SPRITE_COLUMNS", 10)
SPRITE_FRAMES = _int("SPRITE_FRAMES", 100)           # interval = duration / this
SPRITE_QUALITY = _int("SPRITE_QUALITY", 5)

# --- Logging ------------------------------------------------------------------
LOG_MAX_BYTES = _int("LOG_MAX_BYTES", 200 * 1024 * 1024)
