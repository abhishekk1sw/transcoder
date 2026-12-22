"""Webhook delivery: posts finished jobs (webhook_status = 'pending') to the
webhook URL set on the dashboard for the job's publisherID, or to the default URL.

    2xx  -> done job + "delete after delivery" on: copied to query_status, deleted from query_mgr
         -> otherwise: webhook_status = 'sent'
    else -> retried after 1, 5, 15, 30, 60, 60 ... minutes; 'failed' after max_attempts
            (the dashboard's Settings page lists these, with a Resend button)

While the webhook is off or has no URL at all, pending rows wait untouched. A row
whose publisher has no URL any more (entry removed or switched off after the job
was queued) is marked failed with that reason; Resend it after fixing the settings.
"""
from logsetup import setup_logging

setup_logging("webhook.log")

import logging
import time
from datetime import datetime, timedelta

import config
import jobqueue
import webhook

log = logging.getLogger("webhook_sender")


def _now() -> datetime:
    return datetime.now().replace(microsecond=0)


def deliver(row: dict, settings: dict) -> None:
    entryid = row["entryid"]
    attempt = int(row.get("webhook_attempts") or 0) + 1
    target = webhook.target(settings, row.get("publisherID"))
    if target is None:
        pid = row.get("publisherID") or "(none)"
        jobqueue.webhook_gave_up(entryid, "No webhook URL for publisherID %s: its entry is switched off, or there is"
                                          " no default URL. Fix the settings, then Resend." % pid)
        log.warning("%s: no webhook URL for publisherID %s, marked failed", entryid, pid)
        return
    payload = webhook.build_payload(row)
    ok, code, detail, ms = webhook.send(target["url"], payload, target["secret"], settings["timeout"],
                                        delivery_id="%s-%d" % (entryid, attempt))
    where = "%s URL %s" % ("publisher %s" % target["publisher_id"] if target["route"] == "publisher" else "default",
                           target["url"])
    if ok:
        # Mark it sent first: if the delete below fails, the job is never delivered twice.
        jobqueue.webhook_sent(entryid)
        if payload["event"] == "job.done" and settings["delete_after_delivery"]:
            try:
                jobqueue.archive_and_delete(entryid)
                log.info("%s: delivered to %s (HTTP %s, %d ms), archived to query_status and deleted",
                         entryid, where, code, ms)
            except Exception:
                log.exception("%s: delivered (HTTP %s) but archive/delete failed; row kept as 'sent'", entryid, code)
        else:
            log.info("%s: delivered to %s (HTTP %s, %d ms)", entryid, where, code, ms)
        return

    error = "Attempt %d at %s to %s: %s" % (attempt, _now(), where, detail)
    if attempt >= settings["max_attempts"]:
        jobqueue.webhook_gave_up(entryid, error)
        log.error("%s: delivery failed %d times, giving up: %s", entryid, attempt, detail)
    else:
        wait = webhook.next_attempt_delay(attempt)
        jobqueue.webhook_retry(entryid, error, (_now() + timedelta(seconds=wait)).strftime("%Y-%m-%d %H:%M:%S"))
        log.warning("%s: delivery attempt %d failed (%s), retrying in %ds", entryid, attempt, detail, wait)


_move_paused_until = 0.0


def move_failed() -> int:
    """Move failed jobs that are finished with (webhook sent, or none due) to query_failed."""
    global _move_paused_until
    if not config.MOVE_FAILED or time.time() < _move_paused_until:
        return 0
    moved = 0
    for entryid in jobqueue.failed_ready_to_move():
        try:
            status = jobqueue.archive_and_delete(entryid)
        except Exception:
            log.exception("%s: could not move to query_failed; trying again in 5 minutes", entryid)
            _move_paused_until = time.time() + 300
            break
        if status is not None:
            moved += 1
            log.info("%s: failed (status %s), moved to query_failed and query_status, removed from query_mgr",
                     entryid, status)
    return moved


def run_once() -> int:
    settings = webhook.load()
    if not (settings["enabled"] and webhook.has_any_url(settings)):
        return 0
    rows = jobqueue.webhook_due(_now().strftime("%Y-%m-%d %H:%M:%S"))
    for row in rows:
        try:
            deliver(row, settings)
        except Exception:
            log.exception("%s: delivery crashed", row.get("entryid"))
    return len(rows)


if __name__ == "__main__":
    s = webhook.load()
    routes = [p for p in s["publishers"] if p["enabled"]]
    log.info("Webhook sender live (%s; default URL %s; %d publisher URL(s); events %s; delete after delivery %s)",
             "on" if s["enabled"] else "webhook off", s["url"] or "none", len(routes),
             ",".join(s["events"]) or "none", s["delete_after_delivery"])
    while True:
        try:
            sent = run_once()
            move_failed()
            if not sent:
                time.sleep(config.WEBHOOK_POLL)
        except Exception:
            log.exception("webhook loop error")
            time.sleep(30)
