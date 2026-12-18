"""Repackager: status 40 -> 41, re-package existing renditions."""
from logsetup import setup_logging

setup_logging("transcoding.log")

import config
import pipeline
from statuses import Status
from worker import QueueWorker

if __name__ == "__main__":
    QueueWorker("repack", Status.REPACK_QUEUED, Status.REPACK_RUNNING, pipeline.run_repackage,
                max_jobs=config.REPACK_JOBS).run_forever()
