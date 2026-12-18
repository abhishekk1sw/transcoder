"""Catchup packager: status 30 -> 31. Not started by the tmux script; run it if you use catchup."""
from logsetup import setup_logging

setup_logging("catchup.log")

import config
import pipeline
from statuses import Status
from worker import QueueWorker

if __name__ == "__main__":
    QueueWorker("catchup", Status.CATCHUP_QUEUED, Status.CATCHUP_RUNNING, pipeline.run_catchup,
                max_jobs=config.CATCHUP_JOBS).run_forever()
