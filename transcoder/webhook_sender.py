"""Webhook delivery: posts finished jobs (webhook_status = 'pending') to the
webhook URL set on the dashboard.

    2xx  -> done job + "delete after delivery" on: copied to query_status, deleted from query_mgr
         -> otherwise: webhook_status = 'sent'
    else -> retried after 1, 5, 15, 30, 60, 60 ... minutes; 'failed' after max_attempts
            (the dashboard's Settings page lists these, with a Resend button)

While the webhook is off or has no URL, pending rows wait untouched.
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
    payload = webhook.build_payload(row)
    ok, code, detail, ms = webhook.send(settings["url"], payload, settings["secret"], settings["timeout"],
                                        delivery_id="%s-%d" % (entryid, attempt))
    if ok:
        # Mark it sent first: if the delete below fails, the job is never delivered twice.
        jobqueue.webhook_sent(entryid)
        if payload["event"] == "job.done" and settings["delete_after_delivery"]:
            try:
                jobqueue.archive_and_delete(entryid)
                log.info("%s: delivered (HTTP %s, %d ms), archived to query_status and deleted", entryid, code, ms)
            except Exception:
                log.exception("%s: delivered (HTTP %s) but archive/delete failed; row kept as 'sent'", entryid, code)
        else:
            log.info("%s: delivered (HTTP %s, %d ms)", entryid, code, ms)
        return

    error = "Attempt %d at %s: %s" % (attempt, _now(), detail)
    if attempt >= settings["max_attempts"]:
        jobqueue.webhook_gave_up(entryid, error)
        log.error("%s: delivery failed %d times, giving up: %s", entryid, attempt, detail)
    else:
        wait = webhook.next_attempt_delay(attempt)
        jobqueue.webhook_retry(entryid, error, (_now() + timedelta(seconds=wait)).strftime("%Y-%m-%d %H:%M:%S"))
        log.warning("%s: delivery attempt %d failed (%s), retrying in %ds", entryid, attempt, detail, wait)


def run_once() -> int:
    settings = webhook.load()
    if not (settings["enabled"] and settings["url"]):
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
    log.info("Webhook sender live (%s, events %s, delete after delivery %s)",
             s["url"] if s["enabled"] and s["url"] else "webhook off", ",".join(s["events"]) or "none",
             s["delete_after_delivery"])
    while True:
        try:
            if not run_once():
                time.sleep(config.WEBHOOK_POLL)
        except Exception:
            log.exception("webhook loop error")
            time.sleep(30)
