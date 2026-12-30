"""Uploader: status 50 -> 51 -> 2, copies staged output to an S3-mounted dest_path.

A transcode or repackage whose dest_path is on mountpoint-s3 (see storage.py) encodes and
packages on local disk, then hands the upload over here (status 50) and frees its CPU / GPU
slot, so the next file starts encoding while this one copies. UPLOAD_JOBS uploads run at once.
"""
from logsetup import setup_logging

setup_logging("transcoding.log")

import config
import pipeline
from statuses import Status
from worker import QueueWorker

if __name__ == "__main__":
    QueueWorker("upload", Status.UPLOAD_QUEUED, Status.UPLOADING, pipeline.run_upload,
                max_jobs=config.UPLOAD_JOBS).run_forever()
