"""Pick a GPU that is below GPU_USAGE_LIMIT on memory, encoder and decoder."""
from __future__ import annotations

import logging
import subprocess
from typing import Optional

import config

log = logging.getLogger(__name__)


def _usage(gpu: int) -> Optional[tuple]:
    """(mem %, enc %, dec %) from one `nvidia-smi dmon` sample."""
    try:
        out = subprocess.run(["nvidia-smi", "dmon", "-i", str(gpu), "-c", "1"],
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30).stdout
    except (OSError, subprocess.TimeoutExpired) as e:
        log.error("nvidia-smi failed for GPU %s: %s", gpu, e)
        return None
    lines = [l for l in out.decode(errors="replace").splitlines() if l.strip() and not l.startswith("#")]
    if not lines:
        return None
    # columns: gpu pwr gtemp mtemp sm mem enc dec ...
    cols = lines[-1].split()
    try:
        return tuple(0 if c == "-" else int(c) for c in cols[5:8])
    except (ValueError, IndexError):
        log.error("Unexpected nvidia-smi output: %s", lines[-1])
        return None


def free_gpu() -> Optional[int]:
    for gpu in config.GPUS:
        usage = _usage(gpu)
        if usage is not None and max(usage) < config.GPU_USAGE_LIMIT:
            return gpu
        log.info("GPU %s busy or unavailable (mem/enc/dec=%s)", gpu, usage)
    return None
