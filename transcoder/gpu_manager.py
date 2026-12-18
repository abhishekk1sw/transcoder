"""GPU worker: status 10 -> 11, NVDEC decode + NVENC encode."""
from logsetup import setup_logging

setup_logging("transcoding.log")

import config
import gpu_monitor
import pipeline
from statuses import Status
from worker import QueueWorker


def _gpu_slot():
    gpu = gpu_monitor.free_gpu()
    return None if gpu is None else (gpu,)


if __name__ == "__main__":
    QueueWorker("gpu", Status.GPU_QUEUED, Status.GPU_RUNNING, pipeline.run_gpu_transcode,
                max_jobs=config.GPU_JOBS_PER_GPU * len(config.GPUS),
                slot_args=_gpu_slot, no_capacity_sleep=config.GPU_BUSY_SLEEP,
                start_delay=10,
                shared_limit=config.MAX_TRANSCODE_FILES,
                shared_statuses=(Status.GPU_RUNNING, Status.CPU_RUNNING)).run_forever()
