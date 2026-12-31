"""Transcoder HTTP API (WSGI). Same routes and responses as before.

POST /add      register a job (JSON body)        GET /status   queue rows (?tag=N|-1&srv_id=&publisherID=)
POST /remove   archive + delete (?entryid=)      GET /isalive
Zabbix counters (text/plain): /file_queue /file_failed /transcoded_filecount
/transcoded_hours /repackage_filecount /<client>_queue|_completed|_failed
"""
from logsetup import setup_logging

setup_logging("production_server.log")

import json
import logging
import os
from typing import Callable, Dict, Optional, Tuple
from urllib.parse import parse_qs

import api
import config
import db
import jobqueue
import media
from job import save_raw
from statuses import ErrorCode, Status

log = logging.getLogger("server")

# Zabbix per-client counters: entry ids start with "<prefix>_"
CLIENTS = {"amrita": "a", "playflix": "p", "hippix": "h", "one_ott": "o"}

Response = Tuple[str, str, str]     # (http status, content type, body)


# --- request helpers -----------------------------------------------------------

def _body(environ) -> bytes:
    if "transcoder.body" not in environ:
        try:
            length = int(environ.get("CONTENT_LENGTH") or 0)
        except ValueError:
            length = 0
        environ["transcoder.body"] = environ["wsgi.input"].read(length) if length else b""
    return environ["transcoder.body"]


def _params(environ) -> Dict[str, str]:
    """Query string + urlencoded form, like paste.request.parse_formvars."""
    params = {k: v[0] for k, v in parse_qs(environ.get("QUERY_STRING", ""), keep_blank_values=True).items()}
    if "json" not in environ.get("CONTENT_TYPE", ""):
        body = _body(environ).decode("utf-8", errors="replace")
        params.update({k: v[0] for k, v in parse_qs(body, keep_blank_values=True).items()})
    return params


def _json_payload(environ) -> Optional[dict]:
    """/add clients post the JSON either as the raw body or as a form key/value."""
    body = _body(environ).decode("utf-8", errors="replace").strip()
    candidates = [body]
    for key, values in parse_qs(body, keep_blank_values=True).items():
        candidates += [key] + values
    for text in candidates:
        try:
            data = json.loads(text)
            if isinstance(data, dict):
                return data
        except ValueError:
            continue
    return None


def _publisher_id(data: dict) -> str:
    """CMS sends publisherID; accept the common spellings too."""
    for key in ("publisherID", "publisherId", "publisher_id", "publisherid"):
        if data.get(key) not in (None, "", "null", "None"):
            return str(data[key])
    return ""


def _json(data, status: str = "200 OK", indent=None) -> Response:
    return status, "application/json", json.dumps(data, indent=indent, default=str)


def _text(value) -> Response:
    return "200 OK", "text/plain", str(value)


# --- /add validation -------------------------------------------------------------

def allowed_pixel_counts(entryid: str) -> list:
    """VOD ids ('a_9urdk8vx') use VOD_ALLOWED_PIXELS; short ids ('a_1') read
    server_config.yaml [client][type]. Empty list = rejected."""
    parts = entryid.split("_")
    if len(parts) < 2:
        return []
    client, kind = parts[0], parts[1]
    if len(kind) > 1:
        return config.VOD_ALLOWED_PIXELS
    try:
        import yaml
        with open(config.SERVER_CONFIG) as f:
            return list(yaml.safe_load(f)[client][kind] or [])
    except Exception as e:
        log.error("server_config.yaml has no allowed sizes for %s/%s: %s", client, kind, e)
        return []


def inspect_source(entryid: str, info: Optional[dict]):
    """(fields to add to the job JSON, None) if accepted, else (None, reason)."""
    if info is None:
        return None, "ffprobe could not read the source file (corrupt or unsupported container)."
    videos = media.streams(info, "video")
    if not videos:
        log.error("%s: no video stream", entryid)
        return None, "Source has no video stream."
    v = videos[0]
    width, height = int(v.get("coded_width") or 0), int(v.get("coded_height") or 0)
    allowed = allowed_pixel_counts(entryid)
    if width * height not in allowed:
        log.error("%s: %dx%d not allowed (%s)", entryid, width, height, allowed)
        if not allowed:
            return None, ("No allowed resolutions for this entry id: '%s' is not a VOD id and has no entry "
                          "in server_config.yaml." % entryid)
        return None, ("Source resolution %dx%d (%d pixels) is not allowed. Allowed pixel counts: %s"
                      % (width, height, width * height, ", ".join(map(str, allowed))))
    return {"codec_name": v.get("codec_name"), "pix_fmt": v.get("pix_fmt"),
            "display_aspect_ratio": v.get("display_aspect_ratio"),
            "fps": media.fps_from_rate(v.get("r_frame_rate", "")),
            "coded_width": width, "coded_height": height}, ""


def _record_stream_info(entryid: str, info: Optional[dict]) -> None:
    import csv
    with open(config.STREAM_INFO_CSV, "a", newline="") as f:
        csv.writer(f).writerow([entryid, bool(media.streams(info, "video")), bool(media.streams(info, "audio"))])


# --- handlers ----------------------------------------------------------------------

def vod_name(data: dict) -> str:
    """The VOD title from the job JSON ("name", or "title" as a fallback)."""
    return str(data.get("name") or data.get("title") or "").strip()


def add(environ) -> Response:
    data = _json_payload(environ)
    if data is None:
        return _json({"record": "failed", "error": "invalid JSON"}, "400 Bad Request")
    try:
        entryid = data["entryid"]
        row = dict(entryid=entryid, created_at=data["created_at"], status=data["status"],
                   is_hls=data["is_hls"], is_mp4=data["is_mp4"], duration=data["duration"],
                   srv_id=data["srv_id"], is_packing=data.get("is_packaging", ""),
                   publisher_id=_publisher_id(data), name=vod_name(data))
        video_url = data["video_url"]
    except KeyError as e:
        return _json({"record": "failed", "error": "missing field %s" % e}, "400 Bad Request")
    log.info("%s: add request", entryid)

    if str(row["is_packing"]) == "1":
        data["repack"] = 1
        save_raw(entryid, data)
        jobqueue.insert_entry(error=ErrorCode.NONE, **row)
        return _json({"record": "success"})

    if not os.path.exists(video_url):
        log.error("%s: file not present %s", entryid, video_url)
        jobqueue.insert_entry(**dict(row, status=Status.NOT_FOUND), error=ErrorCode.FILE_NOT_FOUND,
                              error_detail="Source file not found on the transcoder server:\n%s" % video_url)
        return _json({"record": "failed", "error": ErrorCode.FILE_NOT_FOUND})

    info = media.probe(video_url)
    _record_stream_info(entryid, info)
    save_raw(entryid, data, config.BACKUP_JSON_DIR)
    fields, reason = inspect_source(entryid, info)
    if fields is None:
        jobqueue.insert_entry(**dict(row, status=Status.FAILED), error=ErrorCode.PARAMS_NOT_MET,
                              error_detail=reason)
        return _json({"record": "failed", "error": ErrorCode.PARAMS_NOT_MET})

    data.update(fields)
    save_raw(entryid, data)
    jobqueue.insert_entry(error=ErrorCode.NONE, **row)
    return _json({"record": "success"})


def remove(environ) -> Response:
    entryid = _params(environ).get("entryid")
    if not entryid:
        return _json({"record": "False", "error": "entryid required"}, "400 Bad Request")
    jobqueue.archive_and_delete(entryid)
    return _json({"record": "True"})


STATUS_COLUMNS = ["entryid", "created_at", "status", "is_hls", "is_mp4", "duration", "srv_id",
                  "name", "error", "is_packing", "sprite", "sprite_duration", "publisherID"]
STATUS_FIELDS = ["entryid", "created_at", "status", "duration", "name", "error", "is_packing",
                 "sprite", "sprite_duration", "publisherID"]


def status(environ) -> Response:
    p = _params(environ)
    sql, args = "SELECT %s FROM query_mgr" % ", ".join(STATUS_COLUMNS), []
    filters = []
    for param, column in (("srv_id", "srv_id"), ("publisherID", "publisherID")):
        if p.get(param):
            filters.append(column + "=%s")
            args.append(p[param])
    if filters:
        sql += " WHERE " + " AND ".join(filters)
    tag = p.get("tag", "-1")
    if tag not in ("-1", "") and tag.isdigit():
        sql += " LIMIT %s"
        args.append(int(tag))
    rows = [dict(zip(STATUS_COLUMNS, r)) for r in db.fetch_all(sql, args)]
    return _json({"queue": [{k: r[k] for k in STATUS_FIELDS} for r in rows]}, indent=4)


def isalive(environ) -> Response:
    return _json({"server status": "200 OK"})


def _count_lines(path) -> int:
    try:
        with open(path) as f:
            return sum(1 for _ in f)
    except FileNotFoundError:
        return 0


def _counter(sql: str, args=()) -> Callable:
    return lambda environ: _text(db.fetch_value(sql, args, default=0))


ROUTES: Dict[str, Callable] = {
    "/add": add,
    "/remove": remove,
    "/status": status,
    "/isalive": isalive,
    "/file_queue": _counter("SELECT COUNT(*) FROM query_mgr WHERE status IN (%s, %s, %s)", Status.IN_PROGRESS),
    "/file_failed": _counter("SELECT COUNT(*) FROM query_failed"),
    "/transcoded_hours": _counter("SELECT SUM(duration) FROM query_completed"),
    "/transcoded_filecount": lambda environ: _text(_count_lines(config.JOB_ENTRY_CSV)),
    "/repackage_filecount": lambda environ: _text(_count_lines(config.JOB_ENTRY_REPACKAGE_CSV)),
}
for _client, _prefix in CLIENTS.items():
    _like = _prefix + "\\_%"        # escape '_' so 'a_%' doesn't match every id starting with 'a'
    ROUTES["/%s_queue" % _client] = _counter("SELECT COUNT(*) FROM query_mgr WHERE entryid LIKE %s", (_like,))
    ROUTES["/%s_completed" % _client] = _counter("SELECT COUNT(*) FROM query_completed WHERE entryid LIKE %s", (_like,))
    ROUTES["/%s_failed" % _client] = _counter("SELECT COUNT(*) FROM query_failed WHERE entryid LIKE %s", (_like,))


# --- WSGI ----------------------------------------------------------------------------

def app(environ, start_response):
    path = environ.get("PATH_INFO", "/").rstrip("/") or "/"
    handler = ROUTES.get(path)
    if handler is None and path.startswith("/api/"):
        handler = lambda env: api.dispatch(env, path)
    if handler is None:
        http_status, ctype, body = _json({"error": "not found"}, "404 Not Found")
    else:
        try:
            http_status, ctype, body = handler(environ)
        except Exception as e:
            log.exception("%s failed", path)
            http_status, ctype, body = _json({"error": str(e)}, "500 Internal Server Error")
    payload = body.encode("utf-8")
    start_response(http_status, [("Content-Type", ctype), ("Content-Length", str(len(payload))),
                                 ("Access-Control-Allow-Origin", "*"),
                                 ("Access-Control-Allow-Headers", "X-API-Token, Content-Type")])
    return [payload]


def serve() -> None:
    log.info("Starting transcoding API on %s:%s", config.SERVER_HOST, config.SERVER_PORT)
    try:
        import bjoern
        bjoern.run(app, config.SERVER_HOST, config.SERVER_PORT)
    except ImportError:
        from socketserver import ThreadingMixIn
        from wsgiref.simple_server import WSGIServer, make_server

        class ThreadingWSGIServer(ThreadingMixIn, WSGIServer):
            daemon_threads = True

        log.warning("bjoern not installed, using the built-in threaded server")
        make_server(config.SERVER_HOST, config.SERVER_PORT, app,
                    server_class=ThreadingWSGIServer).serve_forever()


if __name__ == "__main__":
    serve()
