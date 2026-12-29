"""AES-128 HLS encryption (#EXT-X-KEY METHOD=AES-128) for clear (non-DRM) jobs.

A job asks for it with "is_aes": 1 in its JSON. After Shaka Packager writes the clear
TS / AAC segments, every media segment is encrypted whole with AES-128-CBC (PKCS7
padding) and each media playlist gets

    #EXT-X-KEY:METHOD=AES-128,URI="<AES_KEY_URI>",IV=0x<iv>

Keys: one random 16-byte key and IV per video, kept in AES_KEY_DIR/<entryid>.key (the
raw 16 bytes, what a key server returns) and <entryid>.iv (hex), mode 600. A repackage
reuses them, so the key URL players already have keeps working. The webhook sends key,
IV and URI to the CMS, which must serve the key at AES_KEY_URI (to signed-in viewers).
Keys are never written to logs or shown on the dashboard.

AES_KEY_IN_HLS=true also writes the key into the HLS folder (AES_KEY_FILE_NAME, default
<entryid>.key), copied to the destination with the playlists. With AES_KEY_URI empty the
playlists use that relative name. Anyone who can fetch the playlists can then fetch the
key, so protect the HLS folder (e.g. CloudFront signed cookies) if that matters.
"""
from __future__ import annotations

import logging
import os
import re
import subprocess
from pathlib import Path
from typing import List, Optional, Tuple

import config

log = logging.getLogger(__name__)

SEGMENT_EXT = (".ts", ".aac")          # what the clear packaging writes; subtitles (.vtt) stay clear


def key_paths(entryid: str) -> Tuple[Path, Path]:
    return config.AES_KEY_DIR / ("%s.key" % entryid), config.AES_KEY_DIR / ("%s.iv" % entryid)


def load_key(entryid: str) -> Optional[Tuple[bytes, bytes]]:
    """(key, iv) saved for this video, or None."""
    key_file, iv_file = key_paths(entryid)
    try:
        key = key_file.read_bytes()
        iv = bytes.fromhex(iv_file.read_text().strip())
    except (OSError, ValueError):
        return None
    return (key, iv) if len(key) == 16 and len(iv) == 16 else None


def key_for(entryid: str) -> Tuple[bytes, bytes]:
    """The video's key and IV: the saved ones, else new random ones (saved mode 600)."""
    saved = load_key(entryid)
    if saved:
        return saved
    config.AES_KEY_DIR.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(config.AES_KEY_DIR, 0o700)
    except OSError:              # S3 / FUSE mounts don't do permissions: keys there aren't protected
        log.warning("cannot restrict %s (S3 or other mount?): keep AES_KEY_DIR on local disk",
                    config.AES_KEY_DIR)
    key, iv = os.urandom(16), os.urandom(16)
    key_file, iv_file = key_paths(entryid)
    for path, data in ((key_file, key), (iv_file, iv.hex().encode())):
        fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(data)
    return key, iv


def hls_key_name(entryid: str) -> str:
    """File name of the key copy in the HLS folder (AES_KEY_IN_HLS)."""
    name = os.path.basename(config.AES_KEY_FILE_NAME.format(entryid=entryid)) or "%s.key" % entryid
    return name


def key_uri(entryid: str, publisher_id: str = "") -> str:
    """AES_KEY_URI, or the key file's relative name when the key sits next to the playlists."""
    if config.AES_KEY_URI:
        return config.AES_KEY_URI.format(entryid=entryid, publisherID=publisher_id or "")
    return hls_key_name(entryid) if config.AES_KEY_IN_HLS else ""


def uri_configured() -> bool:
    return bool(config.AES_KEY_URI) or config.AES_KEY_IN_HLS


def _encrypt_file(path: Path, key: bytes, iv: bytes) -> None:
    """Encrypt a segment in place (AES-128-CBC, PKCS7), via a temp file."""
    tmp = path.with_name(path.name + ".enc")
    try:
        from cryptography.hazmat.primitives import padding
        from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    except ImportError:
        subprocess.run(["openssl", "enc", "-aes-128-cbc", "-K", key.hex(), "-iv", iv.hex(),
                        "-in", str(path), "-out", str(tmp)], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    else:
        enc = Cipher(algorithms.AES(key), modes.CBC(iv)).encryptor()
        pad = padding.PKCS7(128).padder()
        with open(path, "rb") as fin, open(tmp, "wb") as fout:
            for block in iter(lambda: fin.read(1 << 20), b""):
                fout.write(enc.update(pad.update(block)))
            fout.write(enc.update(pad.finalize()) + enc.finalize())
    os.replace(tmp, path)


def encrypt_output(job, publisher_id: str = "") -> Tuple[int, List[str]]:
    """Encrypt every media segment in job.hls_dir and add #EXT-X-KEY to its playlist.

    Returns (segments encrypted, problems). Must run on freshly packaged output."""
    if not uri_configured():
        return 0, ["AES_KEY_URI is not set in .env (nor AES_KEY_IN_HLS), so players would have no key URL"]
    try:
        key, iv = key_for(job.entryid)
    except OSError as e:
        return 0, ["cannot save the AES key in AES_KEY_DIR=%s: %s" % (config.AES_KEY_DIR, e)]
    uri = key_uri(job.entryid, publisher_id)
    tag = '#EXT-X-KEY:METHOD=AES-128,URI="%s",IV=0x%s' % (uri, iv.hex())
    hls = Path(job.hls_dir)
    done, problems = 0, []
    for playlist in sorted(hls.glob("*.m3u8")):
        lines = playlist.read_text().splitlines()
        segments = [l for l in lines if l and not l.startswith("#") and l.endswith(SEGMENT_EXT)]
        if not segments:
            continue                      # master playlist, subtitles
        if any(l.startswith("#EXT-X-KEY") for l in lines):
            problems.append("%s already has #EXT-X-KEY (packaged output reused?)" % playlist.name)
            continue
        for name in segments:
            try:
                _encrypt_file(hls / name, key, iv)
                done += 1
            except (OSError, subprocess.CalledProcessError) as e:
                problems.append("%s: %s" % (name, getattr(e, "stderr", None) or e))
                if len(problems) >= 10:
                    return done, problems
        first = next(i for i, l in enumerate(lines) if l.startswith("#EXTINF"))
        lines.insert(first, tag)
        playlist.write_text("\n".join(lines) + "\n")
    if not done and not problems:
        problems.append("no TS / AAC segments found in %s" % hls)
    if not problems and config.AES_KEY_IN_HLS:
        # a copy next to the playlists; published with them (anyone who can read the HLS folder gets it)
        try:
            (hls / hls_key_name(job.entryid)).write_bytes(key)
        except OSError as e:
            problems.append("cannot write the key file into %s: %s" % (hls, e))
    if not problems:
        log.info("%s: AES-128: encrypted %d segments, key URI %s", job.entryid, done, uri)
    return done, problems
