"""query_mgr operations: the job queue every worker shares."""
from __future__ import annotations

from typing import Optional

import db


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
    params.append(entryid)
    db.execute("UPDATE query_mgr SET %s WHERE entryid=%%s" % ", ".join(fields), params)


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
                 publisher_id="", error_detail=None) -> None:
    db.execute(
        "INSERT INTO query_mgr (entryid, created_at, started_at, finished_at, status, is_hls, is_mp4,"
        " duration, srv_id, is_packing, error, publisherID, error_detail, stage)"
        " VALUES (%s, %s, '', '', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (entryid, created_at, status, is_hls, is_mp4, duration, srv_id, is_packing, error, publisher_id,
         error_detail, "intake" if error else "queued"))


def archive_and_delete(entryid: str) -> None:
    """Copy the row to query_status, then remove it from query_mgr."""
    db.execute(
        "INSERT INTO query_status (entryid, created_at, started_at, finished_at, status, duration, taas_status)"
        " SELECT entryid, created_at, started_at, finished_at, status, duration, status"
        " FROM query_mgr WHERE entryid=%s"
        " ON DUPLICATE KEY UPDATE created_at=VALUES(created_at), started_at=VALUES(started_at),"
        " finished_at=VALUES(finished_at)",
        (entryid,))
    db.execute("DELETE FROM query_mgr WHERE entryid=%s", (entryid,))
