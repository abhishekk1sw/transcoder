"""Webhook: settings (edited from the dashboard), payload, signing and sending.

Settings live in SETTINGS_FILE (settings.json), not in .env, so the dashboard can
change them without a restart; every process re-reads the file when it needs it.

Flow: a job reaches a final status -> jobqueue.set_status marks it
webhook_status='pending' if the webhook is on and wants that event ->
webhook_sender.py posts it -> 2xx: row archived to query_status and deleted
(when delete_after_delivery is on), else marked 'sent' -> not 2xx: retried
with backoff, 'failed' after max_attempts.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import socket
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Optional, Tuple

import config

log = logging.getLogger(__name__)

EVENTS = ("done", "failed")
DEFAULTS = {
    "enabled": False,
    "url": "",
    "secret": "",
    "events": ["done"],
    "delete_after_delivery": True,
    "max_attempts": 10,
    "timeout": 15,
}
# seconds to wait before attempt 2, 3, 4 ... (the last value repeats)
BACKOFF = [60, 300, 900, 1800, 3600]
USER_AGENT = "transcoder-webhook/1.0"


# --- settings -------------------------------------------------------------------

def load() -> dict:
    settings = dict(DEFAULTS)
    try:
        with open(config.SETTINGS_FILE) as f:
            data = json.load(f).get("webhook", {})
        settings.update({k: data[k] for k in DEFAULTS if k in data})
    except FileNotFoundError:
        pass
    except (OSError, ValueError) as e:
        log.error("Cannot read %s: %s", config.SETTINGS_FILE, e)
    return settings


def validate(changes: dict, current: dict) -> Tuple[dict, Optional[str]]:
    """Merge dashboard changes into the current settings. Returns (settings, error)."""
    s = dict(current)
    if "enabled" in changes:
        s["enabled"] = bool(changes["enabled"])
    if "url" in changes:
        url = str(changes["url"] or "").strip()
        if url and not url.lower().startswith(("http://", "https://")):
            return current, "URL must start with http:// or https://"
        if len(url) > 2000:
            return current, "URL is too long"
        s["url"] = url
    if "secret" in changes and changes["secret"] is not None:     # None = keep the saved secret
        s["secret"] = str(changes["secret"])
    if "events" in changes:
        events = [e for e in changes["events"] or [] if e in EVENTS]
        s["events"] = events
    if "delete_after_delivery" in changes:
        s["delete_after_delivery"] = bool(changes["delete_after_delivery"])
    for key, lo, hi in (("max_attempts", 1, 50), ("timeout", 2, 60)):
        if key in changes:
            try:
                value = int(changes[key])
            except (TypeError, ValueError):
                return current, "%s must be a number" % key
            if not lo <= value <= hi:
                return current, "%s must be between %d and %d" % (key, lo, hi)
            s[key] = value
    if s["enabled"] and not s["url"]:
        return current, "Set a URL before turning the webhook on"
    return s, None


def save(settings: dict) -> None:
    """Atomic write, readable by the owner only (it holds the signing secret)."""
    path = config.SETTINGS_FILE
    try:
        with open(path) as f:
            data = json.load(f)
    except (OSError, ValueError):
        data = {}
    data["webhook"] = {k: settings[k] for k in DEFAULTS}
    tmp = "%s.tmp" % path
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(data, f, indent=2)
    os.replace(tmp, path)


def public(settings: dict) -> dict:
    """What the dashboard may see: never the secret itself."""
    out = {k: v for k, v in settings.items() if k != "secret"}
    out["has_secret"] = bool(settings.get("secret"))
    return out


def event_for(status) -> Optional[str]:
    try:
        status = int(status)
    except (TypeError, ValueError):
        return None
    return "done" if status == 2 else "failed" if status in (5, 404) else None


def wants(status) -> bool:
    """Should a job that just reached `status` be queued for delivery?"""
    event = event_for(status)
    if event is None:
        return False
    s = load()
    return bool(s["enabled"] and s["url"] and event in s["events"])


# --- payload ----------------------------------------------------------------------

def _num(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def build_payload(row: dict) -> dict:
    """row: query_mgr columns. Output paths come from the job JSON when it exists."""
    import diagnostics
    from job import load_raw

    entryid = row["entryid"]
    event = event_for(row.get("status")) or "test"
    payload = {
        "event": "job.%s" % event,
        "sent_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "entryid": entryid,
        "status": row.get("status"),
        "error": row.get("error") or "",
        "error_detail": diagnostics.mask_secrets(row["error_detail"]) if row.get("error_detail") else None,
        "publisherID": row.get("publisherID") or "",
        "srv_id": row.get("srv_id") or "",
        "name": row.get("name") or "",
        "duration": _num(row.get("duration")),
        "worker": row.get("worker") or "",
        "stage": row.get("stage") or "",
        "created_at": row.get("created_at"),
        "started_at": row.get("started_at"),
        "finished_at": row.get("finished_at"),
        # 1 = repackage job (existing renditions packaged again), 0 = normal transcode
        "is_packing": 1 if str(row.get("is_packing") or "") == "1" else 0,
        "sprite_frame": row.get("sprite") or None,
        "sprite_duration": row.get("sprite_duration") or None,
        "output": None,
    }
    try:
        data = load_raw(entryid)
    except Exception:
        return payload
    dest = str(data.get("dest_path", "")).rstrip("/")
    hls = (data.get("profile") or [{}])[0].get("hls", [])
    thumb_url = data.get("thumbUrl")
    payload["drm"] = str(data.get("is_drm", "")) == "1"
    if event == "done":
        payload["output"] = {
            "hls": "%s/hls/%s/a.m3u8" % (dest, entryid),
            "renditions": [{"vbr": h.get("vbr"), "width": h.get("width"), "height": h.get("height"),
                            "mp4": "%s/mp4/%s_%s.mp4" % (dest, entryid, h.get("vbr"))} for h in hls],
            "thumbnail": thumb_url if thumb_url not in (None, "", "null", "None")
            else "%s/%s.jpg" % (str(data.get("thumb_path", "")).rstrip("/"), entryid),
            "sprite": {"path": "%s/%s.webp" % (str(data.get("sprite_path", "")).rstrip("/"), entryid),
                       "frames": row.get("sprite"), "interval": row.get("sprite_duration")}
            if str(data.get("sprite_tag", "")) == "1" else None,
        }
    return payload


def sample_payload() -> dict:
    return {"event": "job.test", "sent_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "entryid": "test_webhook", "status": 2, "error": "SNF", "error_detail": None,
            "publisherID": "", "srv_id": "", "name": "Webhook test from the transcoder dashboard",
            "duration": 120.0, "worker": "cpu", "stage": "done", "created_at": None, "started_at": None,
            "finished_at": None, "is_packing": 0, "sprite_frame": None, "sprite_duration": None, "output": {"hls": "/dest/hls/test_webhook/a.m3u8", "renditions": [],
                                            "thumbnail": None, "sprite": None}, "drm": False}


# --- sending ----------------------------------------------------------------------

def sign(body: bytes, secret: str) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def send(url: str, payload: dict, secret: str = "", timeout: int = 15,
         delivery_id: str = "") -> Tuple[bool, Optional[int], str, int]:
    """POST the payload. Returns (ok, http_status, detail, milliseconds)."""
    body = json.dumps(payload, default=str).encode()
    headers = {"Content-Type": "application/json", "User-Agent": USER_AGENT,
               "X-Transcoder-Event": payload.get("event", ""),
               "X-Transcoder-Delivery": delivery_id or payload.get("entryid", "")}
    if secret:
        headers["X-Transcoder-Signature"] = sign(body, secret)
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    t0 = time.time()
    ms = lambda: int((time.time() - t0) * 1000)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            text = res.read(2000).decode("utf-8", errors="replace")
            return 200 <= res.status < 300, res.status, text[:500], ms()
    except urllib.error.HTTPError as e:
        text = e.read(2000).decode("utf-8", errors="replace") if e.fp else ""
        return False, e.code, ("HTTP %s %s\n%s" % (e.code, e.reason, text[:500])).strip(), ms()
    except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError, OSError) as e:
        reason = getattr(e, "reason", e)
        return False, None, "Could not connect: %s" % reason, ms()


def next_attempt_delay(attempts_done: int) -> int:
    return BACKOFF[min(max(attempts_done - 1, 0), len(BACKOFF) - 1)]
