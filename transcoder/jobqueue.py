"""query_mgr operations: the job queue every worker shares."""
from __future__ import annotations

import logging
from typing import List, Optional

import db

log = logging.getLogger(__name__)


def next_entry(status: int) -> Optional[str]:
    row = db.fetch_one(
        "SELECT entryid FROM query_mgr WHERE status=%s ORDER BY priority DESC, created_at LIMIT 1",
        (status,))
    return row[0] if row else None


def claim(entryid: str, from_status: int, to_status: int) -> bool:
    """Move a row between states only if nobody else moved it first."""
    return db.execute(
        "UPDATE query_mgr SET status=%s, error='' WHERE entryid=%s AND status=%s",
        (to_status, entryid, from_status)) == 1


def count(statuses) -> int:
    marks = ", ".join(["%s"] * len(statuses))
    return int(db.fetch_value("SELECT COUNT(*) FROM query_mgr WHERE status IN (%s)" % marks, statuses, 0))


def claim_within_limit(entryid: str, from_status: int, to_status: int, running_statuses, limit: int) -> str:
    """claim() that also keeps rows in `running_statuses` under `limit`.
    A MySQL named lock makes count + claim atomic across manager processes.
    Returns 'claimed', 'limit' or 'taken'."""
    marks = ", ".join(["%s"] * len(running_statuses))
    with db.connect() as conn:
        cur = conn.cursor()
        try:
            cur.execute("SELECT GET_LOCK('transcoder_slots', 30)")
            if cur.fetchone()[0] != 1:
                return "limit"
            try:
                cur.execute("SELECT COUNT(*) FROM query_mgr WHERE status IN (%s)" % marks, tuple(running_statuses))
                if cur.fetchone()[0] >= limit:
                    return "limit"
                cur.execute("UPDATE query_mgr SET status=%s, error='' WHERE entryid=%s AND status=%s",
                            (to_status, entryid, from_status))
                conn.commit()
                return "claimed" if cur.rowcount == 1 else "taken"
            finally:
                cur.execute("SELECT RELEASE_LOCK('transcoder_slots')")
                cur.fetchone()
        finally:
            cur.close()


def requeue(from_status: int, to_status: int) -> int:
    return db.execute("UPDATE query_mgr SET status=%s WHERE status=%s", (to_status, from_status))


def result_fields(entryid: str) -> tuple:
    """(error code, error_detail) stored on a job: kept while it waits for its upload."""
    row = db.fetch_one("SELECT error, error_detail FROM query_mgr WHERE entryid=%s", (entryid,))
    return (row[0] or "", row[1]) if row else ("", None)


def set_status(entryid: str, status: int, error: Optional[str] = None,
               duration: Optional[str] = None, name: Optional[str] = None,
               error_detail: Optional[str] = None, finished_at: Optional[str] = None,
               stage: Optional[str] = None) -> None:
    fields, params = ["status=%s"], [status]
    for column, value in (("error", error), ("duration", duration), ("name", name),
                          ("error_detail", error_detail), ("finished_at", finished_at), ("stage", stage)):
        if value is not None:
            fields.append(column + "=%s")
            params.append(value)
    reason = _webhook_reason(status, entryid=entryid)
    if reason is None:
        fields.append("webhook_status='pending', webhook_attempts=0, webhook_next_at=NULL, webhook_error=NULL")
    elif reason:          # a finished job that is not queued: keep the reason for the dashboard
        fields.append("webhook_status='', webhook_error=%s")
        params.append("Not queued: " + reason)
    params.append(entryid)
    db.execute("UPDATE query_mgr SET %s WHERE entryid=%%s" % ", ".join(fields), params)


def _webhook_reason(status, entryid: Optional[str] = None, publisher_id=None) -> Optional[str]:
    """None = queue the finished job for webhook delivery; a text = why it is not queued;
    "" = not a finished status (nothing to record). Never breaks the job."""
    try:
        import webhook
        if webhook.event_for(status) is None:
            return ""
        if publisher_id is None and entryid is not None:
            publisher_id = db.fetch_value("SELECT publisherID FROM query_mgr WHERE entryid=%s", (entryid,)) or ""
        reason = webhook.why_not(status, publisher_id, webhook.load())
        if reason:
            log.info("%s: finished (status %s), webhook not queued: %s", entryid or "", status, reason)
        return reason
    except Exception as e:
        log.exception("%s: webhook check failed", entryid or "")
        return "webhook check failed: %s" % e


def _webhook_wanted(status, entryid: Optional[str] = None, publisher_id=None) -> bool:
    return _webhook_reason(status, entryid, publisher_id) is None


def set_started(entryid: str, started_at: str, worker: str = "") -> None:
    db.execute("UPDATE query_mgr SET started_at=%s, finished_at='', worker=%s, stage='starting',"
               " error_detail=NULL WHERE entryid=%s", (started_at, worker, entryid))


def set_stage(entryid: str, stage: str) -> None:
    """Best effort: tracking must never break a job."""
    try:
        db.execute("UPDATE query_mgr SET stage=%s WHERE entryid=%s", (stage, entryid))
    except Exception:
        pass


def set_sprite(entryid: str, frame_count: int, interval: int) -> None:
    db.execute("UPDATE query_mgr SET sprite=%s, sprite_duration=%s WHERE entryid=%s",
               (frame_count, interval, entryid))


def insert_entry(entryid, created_at, status, is_hls, is_mp4, duration, srv_id, is_packing, error,
                 publisher_id="", error_detail=None, name="") -> None:
    db.execute(
        "INSERT INTO query_mgr (entryid, created_at, started_at, finished_at, status, is_hls, is_mp4,"
        " duration, srv_id, is_packing, error, publisherID, name, error_detail, stage, webhook_status)"
        " VALUES (%s, %s, '', '', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (entryid, created_at, status, is_hls, is_mp4, duration, srv_id, is_packing, error, publisher_id, (name or "")[:255],
         error_detail, "intake" if error else "queued", "pending" if error and _webhook_wanted(status, publisher_id=publisher_id or "") else ""))


# --- webhook delivery queue (webhook_sender.py) ------------------------------------

WEBHOOK_COLUMNS = ["entryid", "name", "publisherID", "srv_id", "status", "error", "error_detail", "stage",
                   "worker", "created_at", "started_at", "finished_at", "duration", "sprite", "sprite_duration",
                   "is_packing", "webhook_attempts"]


def webhook_due(now: str, limit: int = 20) -> list:
    """Rows waiting for delivery whose next attempt time has come (now = 'YYYY-MM-DD HH:MM:SS')."""
    rows = db.fetch_all(
        "SELECT %s FROM query_mgr WHERE webhook_status='pending'"
        " AND (webhook_next_at IS NULL OR webhook_next_at <= %%s) ORDER BY webhook_next_at LIMIT %%s"
        % ", ".join(WEBHOOK_COLUMNS), (now, limit))
    return [dict(zip(WEBHOOK_COLUMNS, r)) for r in rows]


def webhook_sent(entryid: str) -> None:
    db.execute("UPDATE query_mgr SET webhook_status='sent', webhook_attempts=webhook_attempts+1,"
               " webhook_error=NULL, webhook_next_at=NULL WHERE entryid=%s", (entryid,))


def webhook_retry(entryid: str, error: str, next_at: str) -> None:
    db.execute("UPDATE query_mgr SET webhook_attempts=webhook_attempts+1, webhook_error=%s, webhook_next_at=%s"
               " WHERE entryid=%s", (error, next_at, entryid))


def webhook_gave_up(entryid: str, error: str) -> None:
    db.execute("UPDATE query_mgr SET webhook_status='failed', webhook_attempts=webhook_attempts+1,"
               " webhook_error=%s, webhook_next_at=NULL WHERE entryid=%s", (error, entryid))


def webhook_resend(entryid: str) -> int:
    return db.execute("UPDATE query_mgr SET webhook_status='pending', webhook_attempts=0, webhook_error=NULL,"
                      " webhook_next_at=NULL WHERE entryid=%s AND status IN (2, 5, 404)", (entryid,))


ARCHIVE_COLUMNS = ["entryid", "publisherID", "created_at", "started_at", "finished_at", "status", "is_mp4",
                   "is_hls", "duration", "srv_id", "priority", "error", "is_packing", "name", "warning",
                   "taas_status", "sprite", "sprite_duration"]
WARNING_MAX = 20000          # query_status.warning is TEXT (64 KB)


def _int_or_none(value):
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return None


def archive_row(entryid: str) -> Optional[dict]:
    """The query_status row for a query_mgr job (None when the job is not in query_mgr).

    query_status.error is an int, query_mgr.error a code ('TF', 'SNF' ...): error is
    1 for a failed job (status 5 / 404) and 0 otherwise; the code and the exact error
    go in warning. taas_status repeats the status, as the old code did."""
    import diagnostics
    row = db.fetch_one(
        "SELECT entryid, publisherID, created_at, started_at, finished_at, status, is_mp4, is_hls, duration,"
        " srv_id, priority, error, is_packing, name, sprite, sprite_duration, error_detail"
        " FROM query_mgr WHERE entryid=%s", (entryid,))
    if not row:
        return None
    (eid, publisher, created, started, finished, status, is_mp4, is_hls, duration, srv_id, priority,
     code, is_packing, name, sprite, sprite_duration, detail) = row
    status = _int_or_none(status)
    code = str(code or "").strip()
    warning = "\n".join(x for x in (code, diagnostics.mask_secrets(detail) if detail else "") if x) or None
    return {
        "entryid": eid, "publisherID": publisher or None, "created_at": created, "started_at": started,
        "finished_at": finished, "status": status, "is_mp4": _int_or_none(is_mp4), "is_hls": _int_or_none(is_hls),
        "duration": duration, "srv_id": srv_id, "priority": _int_or_none(priority) or 0,
        "error": 1 if status in (5, 404) else 0, "is_packing": _int_or_none(is_packing) or 0, "name": name,
        "warning": warning[:WARNING_MAX] if warning else None, "taas_status": None if status is None else str(status),
        "sprite": _int_or_none(sprite), "sprite_duration": None if sprite_duration in (None, "") else str(sprite_duration),
    }


FAILED_STATUSES = (5, 404)
_columns_cache: dict = {}


def table_columns(table: str) -> List[str]:
    """Column names of a table in this database (cached per process)."""
    if table not in _columns_cache:
        rows = db.fetch_all("SELECT COLUMN_NAME FROM information_schema.COLUMNS"
                            " WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=%s ORDER BY ORDINAL_POSITION", (table,))
        _columns_cache[table] = [r[0] for r in rows]
    return _columns_cache[table]


def _upsert(table: str, row: dict, columns: List[str]) -> None:
    """One row per entryid: update it when there, else insert. Needs no unique key."""
    columns = [c for c in columns if c in row]
    values = [row[c] for c in columns]
    if db.fetch_one("SELECT 1 FROM %s WHERE entryid=%%s LIMIT 1" % table, (row["entryid"],)):
        rest = [c for c in columns if c != "entryid"]
        db.execute("UPDATE %s SET %s WHERE entryid=%%s" % (table, ", ".join("%s=%%s" % c for c in rest)),
                   [row[c] for c in rest] + [row["entryid"]])
    else:
        db.execute("INSERT INTO %s (%s) VALUES (%s)" % (table, ", ".join(columns), ", ".join(["%s"] * len(columns))),
                   values)


def archive_and_delete(entryid: str) -> Optional[int]:
    """Copy the job to query_status with every column; a failed job (status 5 / 404) also to
    query_failed (every column that table has) when MOVE_FAILED is on. Then remove it from
    query_mgr. The same entryid archived again updates its rows in place, never adds a second.
    Returns the job's status, or None when it was not in query_mgr."""
    import config
    row = archive_row(entryid)
    if row is None:
        return None
    _upsert("query_status", row, ARCHIVE_COLUMNS)
    if row["status"] in FAILED_STATUSES and config.MOVE_FAILED:
        wanted = table_columns("query_failed")
        if not wanted:
            raise RuntimeError("table query_failed not found in %s" % config.DB_NAME)
        _upsert("query_failed", row, wanted)
    db.execute("DELETE FROM query_mgr WHERE entryid=%s", (entryid,))
    return row["status"]


def failed_ready_to_move(limit: int = 50) -> List[str]:
    """Failed jobs the CMS has been told about, or that get no webhook: these move to
    query_failed now. Jobs still waiting for (or giving up on) a webhook stay in query_mgr."""
    rows = db.fetch_all("SELECT entryid FROM query_mgr WHERE status IN (5, 404)"
                        " AND COALESCE(webhook_status, '') IN ('', 'sent') ORDER BY entryid LIMIT %s", (limit,))
    return [r[0] for r in rows]
