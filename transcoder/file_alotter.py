"""Routes new jobs (status 0) to the right queue.

    is_packaging == 1                      -> 40 repackage
    file_type != "file"                    -> 5  failed (UFT)
    FORCE_CPU (non-catchup)                -> 20 CPU
    h264 yuv420p, catchup                  -> 30 catchup
    h264 / mpeg2 yuv420p                   -> 10 GPU
    anything else (10-bit, HEVC, ProRes..) -> 20 CPU
"""
from logsetup import setup_logging

setup_logging("file_alotter.log")

import logging
import time

import config
import jobqueue
from encode import gpu_input_format
from job import job_json_path, load_raw
from statuses import ErrorCode, Status

log = logging.getLogger("file_alotter")


def route(data: dict):
    """Return (status, error) for a job JSON."""
    if str(data.get("is_packaging", "")) == "1":
        return Status.REPACK_QUEUED, ErrorCode.NONE
    if str(data.get("file_type", "")).strip() != "file":
        return Status.FAILED, ErrorCode.UNSUPPORTED_FILE_TYPE

    catchup = data.get("catchup", "") not in ("", None)
    if config.FORCE_CPU and not catchup:
        return Status.CPU_QUEUED, ErrorCode.NONE

    codec, pix_fmt = str(data.get("codec_name", "")), str(data.get("pix_fmt", ""))
    if catchup and codec == "h264" and pix_fmt == "yuv420p":
        return Status.CATCHUP_QUEUED, ErrorCode.NONE
    if gpu_input_format(codec, pix_fmt):
        return Status.GPU_QUEUED, ErrorCode.NONE
    return Status.CPU_QUEUED, ErrorCode.NONE


def allot_one() -> bool:
    """Route one new job. Returns False when there was nothing to do."""
    entryid = jobqueue.next_entry(Status.NEW)
    if entryid is None:
        return False
    detail = None
    try:
        data = load_raw(entryid)
    except (OSError, ValueError) as e:
        log.error("%s: cannot read job JSON: %s", entryid, e)
        status, error = Status.FAILED, ErrorCode.JSON_NOT_FOUND
        detail = "Cannot read job JSON %s:\n%s" % (job_json_path(entryid), e)
    else:
        status, error = route(data)
        if error == ErrorCode.UNSUPPORTED_FILE_TYPE:
            detail = "file_type is %r; only \"file\" can be transcoded." % data.get("file_type")
    if jobqueue.claim(entryid, Status.NEW, status):
        if error:
            jobqueue.set_status(entryid, status, error, error_detail=detail, stage="intake")
        else:
            jobqueue.set_stage(entryid, "queued")
        log.info("%s -> status %s %s", entryid, status, error)
    return True


if __name__ == "__main__":
    log.info("File alotter live (FORCE_CPU=%s)", config.FORCE_CPU)
    while True:
        try:
            if not allot_one():
                time.sleep(config.ALOTTER_SLEEP)
        except Exception:
            log.exception("allot loop error")
            time.sleep(config.ALOTTER_SLEEP)
