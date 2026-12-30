"""Values stored in query_mgr.status / query_mgr.error.

These are a contract with the CMS and monitoring, so the numbers and codes
must not change.
"""


class Status:
    NEW = 0
    DONE = 2
    FAILED = 5
    NOT_FOUND = 404

    GPU_QUEUED = 10
    GPU_RUNNING = 11
    CPU_QUEUED = 20
    CPU_RUNNING = 21
    CATCHUP_QUEUED = 30
    CATCHUP_RUNNING = 31
    REPACK_QUEUED = 40
    REPACK_RUNNING = 41
    # finished locally, waiting for / doing the copy to an S3-mounted dest_path (frees the CPU / GPU slot)
    UPLOAD_QUEUED = 50
    UPLOADING = 51

    IN_PROGRESS = (GPU_RUNNING, CPU_RUNNING, CATCHUP_RUNNING)


class ErrorCode:
    NONE = ""
    PARAMS_NOT_MET = "TPNM"         # resolution not allowed for this client
    FILE_NOT_FOUND = "FNF"          # video_url missing on disk
    JSON_NOT_FOUND = "JNF"          # json/<entryid>.json missing
    UNSUPPORTED_FILE_TYPE = "UFT"   # file_type other than "file"
    TRANSCODE_FAILED = "TF"
    PACKAGING_FAILED = "PF"
    SUBTITLE_FAILED = "SF"          # done, but a subtitle could not be converted
    SUBTITLE_NOT_FOUND = "SNF"      # done, job had no subtitles
    READY = "RD"                    # done, with subtitles
