"""CPU worker: status 20 -> 21, libx264."""
from logsetup import setup_logging

setup_logging("transcoding.log")

import config
import pipeline
from statuses import Status
from worker import QueueWorker

if __name__ == "__main__":
    QueueWorker("cpu", Status.CPU_QUEUED, Status.CPU_RUNNING, pipeline.run_cpu_transcode,
                max_jobs=config.CPU_JOBS,
                shared_limit=config.MAX_TRANSCODE_FILES,
                shared_statuses=(Status.GPU_RUNNING, Status.CPU_RUNNING)).run_forever()
