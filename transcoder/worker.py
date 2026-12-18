"""Generic queue worker used by every manager.

Loop: reap finished jobs -> if a slot is free, claim the next queued row
(queued -> running, atomically) -> run the job in a child process.
"""
from __future__ import annotations

import logging
import time
from multiprocessing import Process
from typing import Callable, List, Optional, Sequence, Tuple

import config
import jobqueue

log = logging.getLogger(__name__)


class QueueWorker:
    def __init__(self, name: str, queued: int, running: int, target: Callable, max_jobs: int,
                 slot_args: Optional[Callable[[], Optional[Tuple]]] = None,
                 no_capacity_sleep: int = config.BUSY_SLEEP, start_delay: int = 2,
                 shared_limit: int = 0, shared_statuses: Sequence[int] = ()):
        """
        slot_args: called before claiming a job; returns extra args for `target`
                   (e.g. the GPU to use) or None when there is no capacity right now.
        shared_limit: max rows in `shared_statuses` across every worker (0 = off),
                      e.g. 4 files transcoding on GPU + CPU together.
        """
        self.name, self.queued, self.running = name, queued, running
        self.target, self.max_jobs = target, max(1, max_jobs)
        self.slot_args = slot_args or (lambda: ())
        self.no_capacity_sleep, self.start_delay = no_capacity_sleep, start_delay
        self.jobs: List[Process] = []
        self.shared_limit, self.shared_statuses = shared_limit, tuple(shared_statuses)
        self._waiting_since: Optional[float] = None    # when the limit was first hit
        self._last_limit_log = 0.0

    def _reap(self) -> None:
        for p in self.jobs[:]:
            if not p.is_alive():
                p.join()
                self.jobs.remove(p)

    # --- limit logging: once when reached, again every LIMIT_LOG_EVERY s, once when freed
    def _limit_reached(self, reason: str) -> None:
        waiting = jobqueue.count((self.queued,))
        if waiting:     # only worth a log line when files are actually held back
            now = time.time()
            if self._waiting_since is None:
                self._waiting_since = now
            if now - self._last_limit_log >= config.LIMIT_LOG_EVERY or self._last_limit_log < self._waiting_since:
                log.warning("[%s] Max file limit reached: %s. %d file(s) waiting in queue.",
                            self.name, reason, waiting)
                self._last_limit_log = now
        time.sleep(config.BUSY_SLEEP)

    def _limit_cleared(self) -> None:
        if self._waiting_since is not None:
            log.info("[%s] Slot free after %ds, resuming", self.name, time.time() - self._waiting_since)
            self._waiting_since = None

    def _shared_usage(self) -> int:
        return jobqueue.count(self.shared_statuses) if self.shared_limit else 0

    def tick(self) -> None:
        self._reap()
        if len(self.jobs) >= self.max_jobs:
            self._limit_reached("%d/%d %s jobs running" % (len(self.jobs), self.max_jobs, self.name))
            return
        if self.shared_limit:
            used = self._shared_usage()
            if used >= self.shared_limit:
                self._limit_reached("%d/%d files transcoding (MAX_TRANSCODE_FILES)" % (used, self.shared_limit))
                return

        entryid = jobqueue.next_entry(self.queued)
        if entryid is None:
            self._limit_cleared()
            log.debug("[%s] queue empty", self.name)
            time.sleep(config.IDLE_SLEEP)
            return

        extra = self.slot_args()
        if extra is None:
            log.info("[%s] no capacity, waiting %ss", self.name, self.no_capacity_sleep)
            time.sleep(self.no_capacity_sleep)
            return

        if self.shared_limit:
            result = jobqueue.claim_within_limit(entryid, self.queued, self.running,
                                                 self.shared_statuses, self.shared_limit)
            if result == "limit":
                self._limit_reached("%d/%d files transcoding (MAX_TRANSCODE_FILES)"
                                    % (self.shared_limit, self.shared_limit))
                return
            if result != "claimed":
                return      # someone else took it
        elif not jobqueue.claim(entryid, self.queued, self.running):
            return

        self._limit_cleared()
        p = Process(target=self.target, args=(entryid,) + tuple(extra), name="%s:%s" % (self.name, entryid))
        p.start()
        self.jobs.append(p)
        shared = " (%d/%d files transcoding)" % (self._shared_usage(), self.shared_limit) if self.shared_limit else ""
        log.info("[%s] started %s %s (pid %s), %d/%d %s slots%s", self.name, entryid,
                 extra or "", p.pid, len(self.jobs), self.max_jobs, self.name, shared)
        time.sleep(self.start_delay)

    def run_forever(self) -> None:
        log.info("[%s] worker live, max %d parallel jobs%s", self.name, self.max_jobs,
                 ", shared limit %d files" % self.shared_limit if self.shared_limit else "")
        if config.REQUEUE_STALE_ON_START:
            n = jobqueue.requeue(self.running, self.queued)
            if n:
                log.warning("[%s] re-queued %d job(s) left running by a previous run", self.name, n)
        while True:
            try:
                self.tick()
            except KeyboardInterrupt:
                raise
            except Exception:
                log.exception("[%s] worker loop error", self.name)
                time.sleep(30)
