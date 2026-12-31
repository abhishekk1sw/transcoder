"""AES-128 HLS key server: answers the player's request for AES_KEY_URI.

    GET /hls-keys/{entryid}.key   ->  the video's 16-byte key (application/octet-stream)

The player reads #EXT-X-KEY in the playlist and calls this URL. It must send who the
viewer is, one of:
    Authorization: Bearer <JWT>     (hls.js xhrSetup, ExoPlayer, AVPlayer resource loader)
    ?token=<JWT>                     (Safari native HLS / players that can't add headers)
    cookie "access_token"=<JWT>      (web player on a subdomain of the same site)

The JWT is the one your OTT backend already issues at login (HS256, secret JWT_SECRET,
user id in "sub"). can_watch() decides if that viewer may play this video: put your
subscription / purchase check there. Keys are read from AES_KEY_DIR/<entryid>.key, where
the CMS webhook receiver (transcoder_status.py) saves them.

Use it as a router in your existing FastAPI app:
    from hls_keys import router as hls_keys_router
    app.include_router(hls_keys_router)
or run it alone:
    uvicorn hls_keys:app --host 0.0.0.0 --port 8095
"""
from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Optional

import jwt                                   # pip install PyJWT
from fastapi import APIRouter, FastAPI, HTTPException, Request, Response

log = logging.getLogger("hls_keys")

KEY_DIR = Path(os.getenv("AES_KEY_DIR", "/var/lib/hls-keys"))
JWT_SECRET = os.getenv("JWT_SECRET", "")
JWT_ALGORITHMS = [a.strip() for a in os.getenv("JWT_ALGORITHMS", "HS256").split(",") if a.strip()]
ENTRY_ID = re.compile(r"^[\w.-]{1,100}$")

router = APIRouter()


def viewer_from(request: Request) -> dict:
    """The signed-in viewer's JWT claims, from header, ?token= or cookie. 401 if none / invalid."""
    auth = request.headers.get("authorization", "")
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    token = token or request.query_params.get("token", "") or request.cookies.get("access_token", "")
    if not token:
        raise HTTPException(401, "sign in to play this video")
    if not JWT_SECRET:
        log.error("JWT_SECRET is not set: every key request is refused")
        raise HTTPException(503, "key server not configured")
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=JWT_ALGORITHMS)
    except jwt.ExpiredSignatureError:
        raise HTTPException(401, "session expired")
    except jwt.InvalidTokenError:
        raise HTTPException(401, "invalid token")


def can_watch(claims: dict, entryid: str) -> bool:
    """May this viewer play this video? Replace with your subscription / purchase check,
    e.g. look up the user's active plan and the content's access level in your database.
    Until you do, any signed-in viewer gets the key."""
    return bool(claims.get("sub"))


@router.get("/hls-keys/{entryid}.key")
def get_key(entryid: str, request: Request) -> Response:
    if not ENTRY_ID.match(entryid):
        raise HTTPException(404, "not found")
    claims = viewer_from(request)
    if not can_watch(claims, entryid):
        log.info("key refused: user %s, %s", claims.get("sub"), entryid)
        raise HTTPException(403, "your plan doesn't include this video")
    path = KEY_DIR / ("%s.key" % entryid)
    try:
        key = path.read_bytes()
    except OSError as e:
        # the path goes to the server log only, never to the player
        log.warning("no AES key for %s: %s (%s)", entryid, path, e.strerror or e)
        raise HTTPException(404, "no key for this video")
    if len(key) != 16:
        log.error("%s: key file is %d bytes, expected 16", entryid, len(key))
        raise HTTPException(500, "bad key file")
    return Response(content=key, media_type="application/octet-stream",
                    headers={"Cache-Control": "no-store, private"})   # never cached by CDN / browser


log.info("HLS keys read from %s", KEY_DIR)
if not KEY_DIR.is_dir():
    log.warning("AES_KEY_DIR %s does not exist: every key request will get 404", KEY_DIR)

app = FastAPI(title="HLS key server", docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)

_origins: Optional[str] = os.getenv("CORS_ORIGINS")      # e.g. https://www.yoursite.com,https://app.yoursite.com
if _origins:
    from fastapi.middleware.cors import CORSMiddleware
    app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in _origins.split(",")],
                       allow_credentials=True, allow_methods=["GET"], allow_headers=["Authorization"])
