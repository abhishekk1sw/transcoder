"""Dashboard API, mounted by server.py under /api/.

    GET  /api/stats                       queue counts, limit, GPUs, system, services
    GET  /api/jobs?group=&status=&q=&publisherID=&srv_id=&limit=&offset=
    GET  /api/jobs/<entryid>              row + exact error + job settings + progress
    GET  /api/jobs/<entryid>/logs?kind=ffmpeg|packager&file=&lines=
    POST /api/jobs/<entryid>/retry        failed/done job -> status 0 (re-routed)
    POST /api/jobs/<entryid>/webhook      deliver this job's webhook again
    GET  /api/settings                    webhook settings (secret never returned)
    POST /api/settings                    save webhook settings (JSON body)
    POST /api/webhook/test                send a sample payload ({url?, secret?} to test unsaved values)

If API_TOKEN is set, every call needs header X-API-Token: <token>.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import time
from typing import Dict, Optional, Tuple
from urllib.parse import parse_qs

import config
import db
import diagnostics
import jobqueue
import media
from job import job_json_path, load_raw, normalize_language
from statuses import Status

import logging
log = logging.getLogger("api")

Response = Tuple[str, str, str]
ENTRY_ID = re.compile(r"^[\w.\-]+$")

GROUPS = {
    "queued": (Status.NEW, Status.GPU_QUEUED, Status.CPU_QUEUED, Status.CATCHUP_QUEUED, Status.REPACK_QUEUED,
               Status.UPLOAD_QUEUED),
    "running": (Status.GPU_RUNNING, Status.CPU_RUNNING, Status.CATCHUP_RUNNING, Status.REPACK_RUNNING,
                Status.UPLOADING),
    "done": (Status.DONE,),
    "failed": (Status.FAILED, Status.NOT_FOUND),
}
LIST_COLUMNS = ["entryid", "name", "publisherID", "srv_id", "status", "error", "stage", "worker",
                "created_at", "started_at", "finished_at", "duration", "is_packing", "webhook_status",
                "webhook_attempts"]
SERVICES = ["server.py", "file_alotter.py", "gpu_manager.py", "cpu_manager.py",
            "repackager_manager.py", "webhook_sender.py", "upload_manager.py", "catchup.py"]
RETRYABLE = (Status.FAILED, Status.NOT_FOUND, Status.DONE)

_duration_cache: Dict[str, float] = {}


def _json(data, status: str = "200 OK") -> Response:
    return status, "application/json", json.dumps(data, default=str)


def _error(message: str, status: str = "400 Bad Request") -> Response:
    return _json({"error": message}, status)


def _query(environ) -> Dict[str, str]:
    return {k: v[0] for k, v in parse_qs(environ.get("QUERY_STRING", ""), keep_blank_values=True).items()}


def _json_body(environ) -> dict:
    try:
        length = min(int(environ.get("CONTENT_LENGTH") or 0), 64 * 1024)
    except ValueError:
        length = 0
    raw = environ["wsgi.input"].read(length) if length else b""
    try:
        data = json.loads(raw.decode("utf-8")) if raw else {}
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _authorized(environ) -> bool:
    if not config.API_TOKEN:
        return True
    return environ.get("HTTP_X_API_TOKEN", "") == config.API_TOKEN


# --- helpers ---------------------------------------------------------------------

def _source_seconds(entryid: str) -> float:
    if entryid not in _duration_cache:
        try:
            _duration_cache[entryid] = float(media.duration(load_raw(entryid)["video_url"]) or 0)
        except Exception:
            _duration_cache[entryid] = 0.0
    return _duration_cache[entryid]


_FEATURE_CACHE: Dict[str, tuple] = {}


def _job_json(entryid: str) -> Optional[dict]:
    for path in (config.JSON_DIR / ("%s.json" % entryid), config.BACKUP_JSON_DIR / ("%s.json" % entryid)):
        try:
            with open(path) as f:
                return json.load(f)
        except Exception:
            continue
    return None


def _flag(value) -> bool:
    return str(value if value is not None else "").strip().lower() in ("1", "true", "yes")


def _audio_tracks(data: dict):
    """Audio tracks as the HLS will list them, matching packaging.build_command: the extra language
    files (audioPath), plus the audio inside the video, labelled with audioDefualt. The player's
    default is the track whose language equals audioDefualt (--default_language)."""
    from job import BLANK, normalize_language, parse_tracks
    raw = data.get("audioDefualt")
    if raw in BLANK:
        raw = data.get("audioDefault") or data.get("default_audio")
    default_audio = "" if raw in BLANK else str(raw).strip()
    default_lang = normalize_language(default_audio) or default_audio.lower()
    extra = parse_tracks(data.get("audioPath"))
    tracks = [{"lang": c, "path": p, "source": False,
               "default": bool(default_lang) and (normalize_language(c) or c.lower()) == default_lang}
              for c, p in extra]
    muxed_lang = normalize_language(default_audio)
    tracks.append({"lang": muxed_lang or "", "path": "audio inside the video (highest-bitrate rendition)", "source": True,
                   # alone, the muxed track is always the default; with extra tracks only if no extra track matched
                   "default": (not extra and bool(muxed_lang)) or (bool(muxed_lang) and not any(t["default"] for t in tracks))})
    return tracks, default_audio, default_lang


def features(entryid: str) -> Optional[dict]:
    """What the job asks for, from its JSON: DRM, AES, audio / subtitle languages, repack, sprite.
    Cached per file modification time, so long lists don't re-read every JSON on each poll."""
    path = config.JSON_DIR / ("%s.json" % entryid)
    if not path.exists():
        path = config.BACKUP_JSON_DIR / ("%s.json" % entryid)
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return None
    hit = _FEATURE_CACHE.get(entryid)
    if hit and hit[0] == mtime:
        return hit[1]
    try:
        with open(path) as f:
            data = json.load(f)
    except Exception:
        return None
    from job import parse_tracks
    audio = [code for code, _ in parse_tracks(data.get("audioPath"))]
    _, default_audio, _ = _audio_tracks(data)
    subs = [code for code, _ in parse_tracks(data.get("srtPath"))]
    drm = _flag(data.get("is_drm"))
    out = {
        "drm": drm, "aes": _flag(data.get("is_aes")) and not drm,
        "audio": audio, "subtitles": subs,
        "default_audio": default_audio or None,
        "repack": _flag(data.get("is_packaging")) or _flag(data.get("repack")),
        "sprite": _flag(data.get("sprite_tag")),
        "name": str(data.get("name") or data.get("title") or "").strip(),
    }
    if len(_FEATURE_CACHE) > 5000:
        _FEATURE_CACHE.clear()
    _FEATURE_CACHE[entryid] = (mtime, out)
    return out


def _with_name(row: dict) -> dict:
    """Add the VOD name (from the JSON when the table has none) and the job's feature summary."""
    f = features(row["entryid"]) if row.get("entryid") else None
    if not (row.get("name") or "").strip():
        row["name"] = (f or {}).get("name") or None
    row["features"] = {k: v for k, v in f.items() if k != "name"} if f else None
    return row


def _with_progress(row: dict) -> dict:
    _with_name(row)
    if row.get("status") in (Status.GPU_RUNNING, Status.CPU_RUNNING) and row.get("stage") == "transcoding":
        row["progress"] = diagnostics.progress(row["entryid"], _source_seconds(row["entryid"]))
    return row


def _int_status(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return value


def _rows(sql: str, args=(), columns=LIST_COLUMNS) -> list:
    out = []
    for r in db.fetch_all(sql, args):
        row = dict(zip(columns, r))
        row["status"] = _int_status(row.get("status"))
        out.append(row)
    return out


def _gpus() -> list:
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu",
             "--format=csv,noheader,nounits"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10).stdout
    except (OSError, subprocess.TimeoutExpired):
        return []
    gpus = []
    for line in out.decode(errors="replace").splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 6:
            continue
        num = lambda v: float(v) if v.replace(".", "", 1).isdigit() else None
        gpu = {"index": int(parts[0]), "name": parts[1], "util": num(parts[2]),
               "mem_used": num(parts[3]), "mem_total": num(parts[4]), "temp": num(parts[5])}
        try:
            import gpu_monitor
            usage = gpu_monitor._usage(gpu["index"])
            if usage:
                gpu["mem_util"], gpu["enc"], gpu["dec"] = usage
        except Exception:
            pass
        gpus.append(gpu)
    return gpus


def _system() -> dict:
    mem = {}
    try:
        with open("/proc/meminfo") as f:
            for line in f:
                key, value = line.split(":", 1)
                mem[key] = int(value.split()[0]) * 1024
    except OSError:
        pass
    disks = []
    for path in config.DISK_PATHS:
        try:
            u = shutil.disk_usage(path)
            disks.append({"path": path, "total": u.total, "used": u.used, "free": u.free})
        except OSError:
            pass
    load = os.getloadavg() if hasattr(os, "getloadavg") else (0, 0, 0)
    return {"cpus": os.cpu_count(), "load": [round(x, 2) for x in load],
            "mem_total": mem.get("MemTotal"), "mem_available": mem.get("MemAvailable"), "disks": disks}


def _services() -> list:
    found = {name: [] for name in SERVICES}
    for pid in os.listdir("/proc"):
        if not pid.isdigit():
            continue
        try:
            with open("/proc/%s/cmdline" % pid, "rb") as f:
                args = f.read().decode(errors="replace").split("\0")
        except OSError:
            continue
        if not args or "python" not in os.path.basename(args[0]):
            continue
        for name in SERVICES:
            if any(os.path.basename(a) == name for a in args[1:3]):
                found[name].append(int(pid))
    return [{"name": n, "running": bool(p), "pids": p} for n, p in found.items()]


# --- handlers ----------------------------------------------------------------------

def stats(environ) -> Response:
    counts = {_int_status(s): int(n) for s, n in db.fetch_all("SELECT status, COUNT(*) FROM query_mgr GROUP BY status")}
    c = lambda *statuses: sum(counts.get(s, 0) for s in statuses)
    totals = {}
    moved = " AND entryid NOT IN (SELECT entryid FROM query_mgr)"
    for key, sql in (("completed", "SELECT COUNT(*) FROM query_status WHERE status = 2" + moved),
                     ("failed", "SELECT COUNT(*) FROM query_status WHERE status IN (5, 404)" + moved),
                     ("seconds", "SELECT SUM(duration + 0) FROM query_status WHERE status = 2" + moved)):
        try:
            totals[key] = float(db.fetch_value(sql, default=0))
        except Exception:
            totals[key] = None
    # all-time = moved to query_status + still in query_mgr
    if totals.get("completed") is not None:
        totals["completed"] += c(Status.DONE)
    if totals.get("failed") is not None:
        totals["failed"] += c(*GROUPS["failed"])
    try:
        totals["seconds"] = (totals.get("seconds") or 0) + float(db.fetch_value(
            "SELECT SUM(duration + 0) FROM query_mgr WHERE status = 2", default=0) or 0)
    except Exception:
        pass
    running = _rows("SELECT %s FROM query_mgr WHERE status IN (11, 21, 31, 41, 50, 51) ORDER BY started_at"
                    % ", ".join(LIST_COLUMNS))
    recent_failed = _rows("SELECT %s FROM query_mgr WHERE status IN (5, 404) ORDER BY created_at DESC LIMIT 8"
                          % ", ".join(LIST_COLUMNS))
    import encode
    return _json({
        "time": time.strftime("%Y-%m-%d %H:%M:%S"),
        "counts": counts,
        "groups": {g: c(*s) for g, s in GROUPS.items()},
        "queues": {
            "gpu": {"queued": c(10), "running": c(11), "max": config.GPU_JOBS_PER_GPU * len(config.GPUS)},
            "cpu": {"queued": c(20), "running": c(21), "max": config.CPU_JOBS},
            "catchup": {"queued": c(30), "running": c(31), "max": config.CATCHUP_JOBS},
            "repack": {"queued": c(40), "running": c(41), "max": config.REPACK_JOBS},
            "upload": {"queued": c(50), "running": c(51), "max": config.UPLOAD_JOBS},
            "new": {"queued": c(0)},
        },
        "limit": {"max": config.MAX_TRANSCODE_FILES, "running": c(11, 21),
                  "waiting": c(10, 20)},
        "totals": totals,
        "running": [_with_progress(r) for r in running],
        "recent_failed": [_with_name(r) for r in recent_failed],
        "webhook": _webhook_summary(),
        "gpus": _gpus(),
        "system": _system(),
        "services": _services(),
        "config": {"cpu_mode": encode.cpu_mode(), "cpu_preset": config.CPU_PRESET, "cpu_crf": config.CPU_CRF,
                   "force_cpu": config.FORCE_CPU, "gpus": config.GPUS, "gpu_jobs_per_gpu": config.GPU_JOBS_PER_GPU,
                   "gpu_usage_limit": config.GPU_USAGE_LIMIT, "cpu_jobs": config.CPU_JOBS},
    })


def history(environ) -> Response:
    """Finished jobs per day for the dashboard chart: done, failed and hours of video, from
    query_mgr plus query_status (rows already moved out of query_mgr). ?days=14 (max 90)."""
    from datetime import date, timedelta
    q = _query(environ)
    days = max(1, min(90, int(q["days"]) if q.get("days", "").isdigit() else 14))
    since = (date.today() - timedelta(days=days - 1)).isoformat()
    sql = ("SELECT d, SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END), SUM(CASE WHEN status IN (5, 404) THEN 1 ELSE 0 END),"
           " SUM(CASE WHEN status = 2 THEN duration + 0 ELSE 0 END) FROM ("
           " SELECT LEFT(created_at, 10) AS d, status, duration FROM query_mgr"
           "  WHERE status IN (2, 5, 404) AND created_at >= %s"
           " UNION ALL"
           " SELECT LEFT(created_at, 10) AS d, status, duration FROM query_status"
           "  WHERE created_at >= %s AND entryid NOT IN (SELECT entryid FROM query_mgr)"
           ") t GROUP BY d ORDER BY d")
    try:
        rows = {r[0]: r for r in db.fetch_all(sql, (since, since))}
    except Exception as e:
        return _error("history unavailable: %s" % e, "500 Internal Server Error")
    out = []
    for i in range(days):
        d = (date.today() - timedelta(days=days - 1 - i)).isoformat()
        r = rows.get(d)
        out.append({"date": d, "done": int(r[1] or 0) if r else 0, "failed": int(r[2] or 0) if r else 0,
                    "hours": round(float(r[3] or 0) / 3600, 2) if r else 0.0})
    return _json({"days": out})


def settings_config(environ) -> Response:
    """Read-only view of the transcoder's .env settings (no secrets) for the Settings page."""
    import encode
    return _json({
        "encoding": {
            "cpu_mode": encode.cpu_mode(), "cpu_mode_setting": config.CPU_MODE, "cpu_preset": config.CPU_PRESET,
            "cpu_two_pass": config.CPU_TWO_PASS, "cpu_crf": config.CPU_CRF, "cpu_peak_ratio": config.CPU_PEAK_RATIO,
            "cpu_threads": config.CPU_THREADS, "cpu_chunk_seconds": config.CPU_CHUNK_SECONDS,
            "cpu_chunk_threads": config.CPU_CHUNK_THREADS, "force_cpu": config.FORCE_CPU,
        },
        "capacity": {
            "max_transcode_files": config.MAX_TRANSCODE_FILES, "cpu_jobs": config.CPU_JOBS, "gpus": config.GPUS,
            "gpu_jobs_per_gpu": config.GPU_JOBS_PER_GPU, "gpu_usage_limit": config.GPU_USAGE_LIMIT,
            "repack_jobs": config.REPACK_JOBS, "upload_jobs": config.UPLOAD_JOBS,
        },
        "storage": {
            "stage_output": config.STAGE_OUTPUT, "local_work_dir": str(config.LOCAL_WORK_DIR),
            "defer_upload": config.DEFER_UPLOAD, "move_failed": config.MOVE_FAILED,
            "packaging_log_dir": str(config.PACKAGING_LOG_DIR), "ffmpeg_log_dir": str(config.FFMPEG_LOG_DIR),
        },
        "encryption": {
            "aes_key_uri": config.AES_KEY_URI, "aes_key_dir": str(config.AES_KEY_DIR),
            "aes_key_in_hls": config.AES_KEY_IN_HLS, "aes_key_file_name": config.AES_KEY_FILE_NAME,
        },
        "tools": {"ffmpeg": str(config.FFMPEG), "packager": str(config.PACKAGER), "packager_drm": str(config.PACKAGER_DRM)},
    })


ARCHIVE_LIST = ["entryid", "name", "publisherID", "srv_id", "status", "warning", "created_at", "started_at",
                "finished_at", "duration", "is_packing"]


def _from_archive(row: dict) -> dict:
    """A query_status row shaped like a query_mgr job: warning holds the error code, then the detail."""
    code, _, detail = (row.pop("warning", None) or "").partition("\n")
    row.update(error=code.strip(), error_detail=detail.strip() or None,
               stage="done" if row.get("status") == Status.DONE else "moved", worker="",
               webhook_status="sent", webhook_attempts=0, archived=True)
    return row


def _archive_filters(q: dict, mgr: bool):
    """WHERE parts for one side of the done/failed list (query_mgr or query_status)."""
    where, args = [], []
    if q.get("q"):
        where.append("(entryid LIKE %s OR name LIKE %s)")
        args += ["%" + q["q"] + "%"] * 2
    for param in ("publisherID", "srv_id"):
        if q.get(param):
            where.append("%s=%%s" % param)
            args.append(q[param])
    if q.get("error"):
        where.append("error=%s" if mgr else "warning LIKE %s")
        args.append(q["error"] if mgr else q["error"] + "%")
    return where, args


FINISHED_COLUMNS = ["entryid", "name", "publisherID", "srv_id", "status", "error", "created_at", "started_at",
                    "finished_at", "duration", "is_packing", "stage", "worker", "webhook_status", "webhook_attempts", "src"]


def finished_jobs(q: dict, statuses: tuple, queue_only: bool = False, archive_only: bool = False) -> Response:
    """Done or failed jobs from both tables: still in query_mgr, plus the ones already moved to
    query_status (delivered and deleted, or moved to query_failed). Newest first."""
    marks = ", ".join(["%s"] * len(statuses))
    parts, args = [], []
    if not archive_only:
        w, a = _archive_filters(q, mgr=True)
        parts.append("SELECT entryid, name, publisherID, srv_id, status, error, created_at, started_at, finished_at,"
                     " duration, is_packing, stage, worker, webhook_status, webhook_attempts, 'queue' AS src"
                     " FROM query_mgr WHERE status IN (%s)%s" % (marks, "".join(" AND " + x for x in w)))
        args += list(statuses) + a
    if not queue_only:
        w, a = _archive_filters(q, mgr=False)
        parts.append("SELECT entryid, name, publisherID, srv_id, status, warning, created_at, started_at, finished_at,"
                     " duration, is_packing, NULL, NULL, NULL, NULL, 'archive'"
                     " FROM query_status WHERE status IN (%s) AND entryid NOT IN (SELECT entryid FROM query_mgr)%s"
                     % (marks, "".join(" AND " + x for x in w)))
        args += list(statuses) + a
    union = " UNION ALL ".join(parts)
    limit = min(int(q["limit"]) if q.get("limit", "").isdigit() else 50, 500)
    offset = int(q["offset"]) if q.get("offset", "").isdigit() else 0
    try:
        total = int(db.fetch_value("SELECT COUNT(*) FROM (%s) t" % union, args, 0))
        rows = _rows("SELECT * FROM (%s) t ORDER BY created_at DESC LIMIT %%s OFFSET %%s" % union,
                     args + [limit, offset], FINISHED_COLUMNS)
    except Exception as e:
        if queue_only:
            raise
        log.warning("done/failed list from query_status failed (%s); showing query_mgr only", e)
        return finished_jobs(q, statuses, queue_only=True)
    out = []
    for r in rows:
        if r.pop("src") == "archive":
            r["warning"] = r.pop("error")
            for k in ("stage", "worker", "webhook_status", "webhook_attempts"):
                r.pop(k, None)
            r = _from_archive(r)
        out.append(_with_name(r))
    return _json({"total": total, "limit": limit, "offset": offset, "jobs": out})


def jobs(environ) -> Response:
    q = _query(environ)
    # done / failed: include jobs already moved to query_status; ?source=queue = query_mgr only,
    # ?source=archive = moved ones only
    if q.get("group") in ("done", "failed") and q.get("source") != "queue" and not q.get("webhook"):
        return finished_jobs(q, GROUPS[q["group"]], archive_only=q.get("source") == "archive")
    where, args = [], []
    if q.get("group") in GROUPS:
        statuses = GROUPS[q["group"]]
        where.append("status IN (%s)" % ", ".join(["%s"] * len(statuses)))
        args += list(statuses)
    if q.get("status", "").lstrip("-").isdigit():
        where.append("status=%s")
        args.append(int(q["status"]))
    if q.get("q"):
        where.append("(entryid LIKE %s OR name LIKE %s)")
        args += ["%" + q["q"] + "%"] * 2
    if q.get("webhook") in ("pending", "failed", "sent"):
        where.append("webhook_status=%s")
        args.append(q["webhook"])
    for param in ("publisherID", "srv_id", "worker", "error"):
        if q.get(param):
            where.append("%s=%%s" % param)
            args.append(q[param])
    limit = min(int(q["limit"]) if q.get("limit", "").isdigit() else 50, 500)
    offset = int(q["offset"]) if q.get("offset", "").isdigit() else 0
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    total = int(db.fetch_value("SELECT COUNT(*) FROM query_mgr" + clause, args, 0))
    rows = _rows("SELECT %s FROM query_mgr%s ORDER BY created_at DESC LIMIT %%s OFFSET %%s"
                 % (", ".join(LIST_COLUMNS), clause), args + [limit, offset])
    return _json({"total": total, "limit": limit, "offset": offset, "jobs": [_with_progress(r) for r in rows]})


def archived_job_detail(entryid: str) -> Response:
    """A job no longer in query_mgr: delivered and deleted (done), or moved to query_failed
    (failed). Read-only view from query_status."""
    columns = ARCHIVE_LIST + ["sprite", "sprite_duration"]
    rows = _rows("SELECT %s FROM query_status WHERE entryid=%%s LIMIT 1" % ", ".join(columns), (entryid,), columns)
    if not rows:
        return _error("job %s not found" % entryid, "404 Not Found")
    row = _with_name(_from_archive(rows[0]))
    row.update(source_seconds=_source_seconds(entryid) or None, progress=None, webhook_next_at=None, webhook_error=None)
    if row.get("error_detail"):
        row["error_detail"] = diagnostics.mask_secrets(row["error_detail"])
    logs = [{"kind": "ffmpeg", "file": p.name, "size": p.stat().st_size} for p in diagnostics.ffmpeg_logs(entryid)]
    pk = diagnostics.packager_log(entryid)
    if pk.exists():
        logs.append({"kind": "packager", "file": pk.name, "size": pk.stat().st_size})
    return _json({"job": row, "settings": _job_settings(entryid), "logs": logs, "can_retry": False})


def _job_settings(entryid: str) -> Optional[dict]:
    data = _job_json(entryid)
    if data is None:
        return None
    from job import parse_tracks
    hls = (data.get("profile") or [{}])[0].get("hls", [])
    drm = data.get("drm") or {}
    audio, default_audio, default_lang = _audio_tracks(data)
    subs = [{"lang": c, "path": p, "found": os.path.exists(p), "default": normalize_language(c) == "en"}
            for c, p in parse_tracks(data.get("srtPath"))]
    is_drm = _flag(data.get("is_drm"))
    is_aes = _flag(data.get("is_aes")) and not is_drm
    aes_info = None
    if is_aes:
        import aes
        key_file, _ = aes.key_paths(entryid)
        aes_info = {"key_uri": aes.key_uri(entryid, data.get("publisherID") or data.get("publisher_id") or ""),
                    "key_saved": key_file.exists(), "key_in_hls": config.AES_KEY_IN_HLS,
                    "method": "AES-128 (CBC, whole segment)"}
    drm_info = None
    if is_drm:
        drm_info = {"kid": drm.get("kid"), "has_key": bool(drm.get("key")), "scheme": "cbcs",
                    "systems": ["Widevine", "FairPlay"], "key_uri": "skd://%s" % drm["kid"] if drm.get("kid") else None}
    return {
        "audio": audio, "subtitle_tracks": subs, "drm": drm_info, "aes": aes_info,
        "video_url": data.get("video_url"), "dest_path": data.get("dest_path"),
        "codec_name": data.get("codec_name"), "pix_fmt": data.get("pix_fmt"), "fps": data.get("fps"),
        "ratio": data.get("ratio"), "resolution": "%sx%s" % (data.get("coded_width", "?"), data.get("coded_height", "?")),
        "file_type": data.get("file_type"), "catchup": data.get("catchup", ""),
        "is_drm": is_drm, "drm_kid": drm.get("kid"),     # never expose the key
        "is_aes": is_aes,
        "subtitles": data.get("srtPath"), "audio_tracks": data.get("audioPath"),
        "default_audio": default_audio or None, "default_audio_lang": default_lang or None, "sprite": str(data.get("sprite_tag", "")) == "1",
        "renditions": [{k: h.get(k) for k in ("vbr", "abr", "width", "height", "vprofile", "vlevel")} for h in hls],
    }


def job_detail(environ, entryid: str) -> Response:
    columns = LIST_COLUMNS + ["error_detail", "sprite", "sprite_duration", "webhook_next_at", "webhook_error"]
    rows = _rows("SELECT %s FROM query_mgr WHERE entryid=%%s" % ", ".join(columns), (entryid,), columns)
    if not rows:
        return archived_job_detail(entryid)
    row = _with_progress(rows[0])
    row["source_seconds"] = _source_seconds(entryid) or None
    # Jobs that failed before error_detail existed: read the logs now
    if not row.get("error_detail") and row["status"] in GROUPS["failed"]:
        live = diagnostics.ffmpeg_error(entryid)
        if row.get("error") == "PF" or not live:
            live = (live + "\n\n" if live else "") + diagnostics.packager_error(entryid)
        row["error_detail"] = live.strip() or None
        row["error_detail_source"] = "logs"
    for key in ("error_detail", "webhook_error"):
        if row.get(key):
            row[key] = diagnostics.mask_secrets(row[key])
    logs = [{"kind": "ffmpeg", "file": p.name, "size": p.stat().st_size} for p in diagnostics.ffmpeg_logs(entryid)]
    pk = diagnostics.packager_log(entryid)
    if pk.exists():
        logs.append({"kind": "packager", "file": pk.name, "size": pk.stat().st_size})
    import webhook
    return _json({"job": row, "settings": _job_settings(entryid), "logs": logs,
                  "webhook_target": webhook.describe_target(webhook.load(), row.get("publisherID")),
                  "can_retry": row["status"] in RETRYABLE and job_json_path(entryid).exists()})


def job_logs(environ, entryid: str) -> Response:
    q = _query(environ)
    lines = min(int(q["lines"]) if q.get("lines", "").isdigit() else 300, 5000)
    if q.get("kind") == "packager":
        path = diagnostics.packager_log(entryid)
    else:
        files = diagnostics.ffmpeg_logs(entryid)
        wanted = q.get("file")
        path = next((p for p in files if p.name == wanted), files[0] if files else None)
    if path is None or not path.exists():
        return _json({"file": None, "lines": []})
    return _json({"file": path.name, "lines": diagnostics.tail_lines(path, lines)})


def job_retry(environ, entryid: str) -> Response:
    row = db.fetch_one("SELECT status FROM query_mgr WHERE entryid=%s", (entryid,))
    if not row:
        return _error("job %s not found" % entryid, "404 Not Found")
    if _int_status(row[0]) not in RETRYABLE:
        return _error("job is %s; only failed or done jobs can be retried" % row[0], "409 Conflict")
    if not job_json_path(entryid).exists():
        return _error("job JSON is missing (the job never passed /add), re-submit it from the CMS", "409 Conflict")
    db.execute("UPDATE query_mgr SET status=%s, error='', error_detail=NULL, stage='queued', worker='',"
               " started_at='', finished_at='', webhook_status='', webhook_attempts=0, webhook_next_at=NULL,"
               " webhook_error=NULL WHERE entryid=%s", (Status.NEW, entryid))
    _duration_cache.pop(entryid, None)
    return _json({"ok": True, "entryid": entryid, "status": Status.NEW})


def _webhook_summary() -> dict:
    import webhook
    s = webhook.load()
    counts = {str(k): int(n) for k, n in db.fetch_all(
        "SELECT webhook_status, COUNT(*) FROM query_mgr WHERE webhook_status IN ('pending', 'failed')"
        " GROUP BY webhook_status")}
    from urllib.parse import urlparse
    return {"enabled": bool(s["enabled"] and webhook.has_any_url(s)), "host": urlparse(s["url"]).netloc if s["url"] else "",
            "publishers": sum(1 for p in s["publishers"] if p["enabled"] and p["url"]),
            "events": s["events"], "delete_after_delivery": s["delete_after_delivery"],
            "pending": counts.get("pending", 0), "failed": counts.get("failed", 0)}


def _known_publishers() -> list:
    """publisherIDs seen in query_mgr, to suggest in the dashboard form."""
    try:
        return [str(r[0]) for r in db.fetch_all(
            "SELECT DISTINCT publisherID FROM query_mgr WHERE publisherID IS NOT NULL AND publisherID<>''"
            " ORDER BY publisherID LIMIT 500")]
    except Exception:
        return []


def settings_get(environ) -> Response:
    import webhook
    return _json({"webhook": webhook.public(webhook.load()), "known_publishers": _known_publishers()})


def settings_save(environ) -> Response:
    import webhook
    changes = _json_body(environ).get("webhook")
    if not isinstance(changes, dict):
        return _error('send {"webhook": {...}}')
    settings, problem = webhook.validate(changes, webhook.load())
    if problem:
        return _error(problem, "422 Unprocessable Entity")
    webhook.save(settings)
    return _json({"ok": True, "webhook": webhook.public(settings)})


def webhook_test(environ) -> Response:
    """Send a sample payload to the saved URL, or to the URL / secret typed in the form.

    {"publisher_id": "..."} tests that publisher's entry (saved secret unless one is typed)."""
    import webhook
    body, saved = _json_body(environ), webhook.load()
    base = {"url": saved["url"], "secret": saved["secret"]}
    pid = str(body.get("publisher_id") or "").strip()
    if pid:
        lookup = str(body.get("id_before") or pid).strip()
        base = next(({"url": p["url"], "secret": p["secret"]} for p in saved["publishers"]
                      if p["publisher_id"] == lookup), {"url": "", "secret": ""})
    url = str(body.get("url") or base["url"]).strip()
    secret = base["secret"] if body.get("secret") is None else str(body["secret"])
    if not url.lower().startswith(("http://", "https://")):
        return _error("Set an http:// or https:// URL first", "422 Unprocessable Entity")
    payload = webhook.sample_payload()
    payload["publisherID"] = pid
    ok, code, detail, ms = webhook.send(url, payload, secret, saved["timeout"], "test")
    return _json({"ok": ok, "status": code, "ms": ms, "response": detail, "signed": bool(secret)})


def job_webhook_resend(environ, entryid: str) -> Response:
    if not jobqueue.webhook_resend(entryid):
        return _error("only a done or failed job still in query_mgr can be sent", "409 Conflict")
    return _json({"ok": True, "entryid": entryid, "webhook_status": "pending"})


def dispatch(environ, path: str) -> Response:
    if not _authorized(environ):
        return _error("missing or wrong X-API-Token", "401 Unauthorized")
    method = environ.get("REQUEST_METHOD", "GET").upper()
    parts = [p for p in path.split("/") if p][1:]          # drop "api"
    if parts == ["stats"]:
        return stats(environ)
    if parts == ["jobs"]:
        return jobs(environ)
    if parts == ["history"]:
        return history(environ)
    if parts == ["config"]:
        return settings_config(environ)
    if parts == ["settings"]:
        return settings_save(environ) if method == "POST" else settings_get(environ)
    if parts == ["webhook", "test"]:
        return webhook_test(environ) if method == "POST" else _error("use POST", "405 Method Not Allowed")
    if len(parts) >= 2 and parts[0] == "jobs":
        entryid = parts[1]
        if not ENTRY_ID.match(entryid):
            return _error("bad entry id")
        if len(parts) == 2:
            return job_detail(environ, entryid)
        if parts[2:] == ["logs"]:
            return job_logs(environ, entryid)
        if parts[2:] == ["retry"]:
            return job_retry(environ, entryid) if method == "POST" else _error("use POST", "405 Method Not Allowed")
        if parts[2:] == ["webhook"]:
            return job_webhook_resend(environ, entryid) if method == "POST" else _error("use POST", "405 Method Not Allowed")
    return _error("not found", "404 Not Found")
