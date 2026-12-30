# Transcoder

The API receives jobs, workers pull them from `query_mgr` by status, and each job ends as HLS output (clear or DRM).

```
POST /add ──> query_mgr status 0
                 │  file_alotter.py
   ┌─────────────┼───────────────┬────────────────┐
   ▼             ▼               ▼                ▼
 10 GPU        20 CPU         30 catchup       40 repackage
 gpu_manager   cpu_manager    catchup.py       repackager_manager
   │ (unsupported source → 20) │                │
   └──────► encode → thumbnail → subtitles → package → sprite ◄┘
                         │
                 2 done (RD / SNF / SF)   or   5 failed (TF / PF)
```

| Status | Meaning | Status | Meaning |
|---|---|---|---|
| 0 | new | 2 | done |
| 10 / 11 | GPU queued / running | 5 | failed |
| 20 / 21 | CPU queued / running | 404 | source file not found |
| 30 / 31 | catchup queued / running | | |
| 40 / 41 | repackage queued / running | | |

Error codes: `RD` done with subtitles, `SNF` done without subtitles, `SF` done but a subtitle failed,
`TF` transcode failed, `PF` packaging failed, `TPNM` resolution not allowed, `FNF` file missing,
`JNF` job JSON missing, `UFT` unsupported `file_type`.

## Files

| File | Role |
|---|---|
| `server.py` | HTTP API (`/add`, `/status`, `/remove`, Zabbix counters) |
| `file_alotter.py` | routes status 0 to a queue |
| `gpu_manager.py` / `cpu_manager.py` / `repackager_manager.py` / `catchup.py` | queue workers |
| `worker.py` | generic queue worker (claim → child process → reap) |
| `pipeline.py` | job runners: transcode, repackage, catchup |
| `encode.py` | ffmpeg commands (NVENC and libx264) |
| `chunked.py` | chunked parallel two-pass CPU encoding (`CPU_MODE=chunked`) |
| `packaging.py` | Shaka Packager command (clear TS or fMP4 + DRM) |
| `subtitles.py` | SRT → WebVTT (also a CLI: `python3 subtitles.py in.srt out.vtt`) |
| `thumbnails.py` | poster thumbnail and seek sprite |
| `job.py` | job JSON → `Job` object |
| `jobqueue.py` / `db.py` | `query_mgr` queries / MySQL connection |
| `media.py` | ffprobe helpers |
| `api.py` | dashboard API (`/api/*`) |
| `webhook.py` / `webhook_sender.py` | webhook settings, payload, signing / delivery service with retries |
| `diagnostics.py` | exact error lines and progress from ffmpeg / packager logs |
| `gpu_monitor.py` | picks a GPU under `GPU_USAGE_LIMIT` |
| `config.py` | every setting; override in `.env` |
| `statuses.py` | status and error codes |

## Deploy

Needs Python 3.8+.

```bash
cd /root/transcoder
tmux kill-session -t transcoder          # stop the old services
# keep: json/ backup_json/ log/ server_config.yaml packager-linux-2.4.3 *.csv
# copy the new files in, then delete the old ones listed below
python3 -m venv env && source env/bin/activate
pip install -r requirements.txt          # bjoern needs: apt install libev-dev
cp .env.example .env && nano .env        # set DB_PASSWORD
mysql -u root -p transcoder_db < migrations/001_add_publisher_id.sql   # once
mysql -u root -p transcoder_db < migrations/002_tracking.sql           # once
mysql -u root -p transcoder_db < migrations/003_webhook.sql            # once
./start_transcoder_tmux.sh
```

Old files replaced by this version, safe to delete: `conf.py app_logger.py transcode_features.py
gpu_transcode.py gpu_transcode.pyc cpu_transcode.py repackager.py gpu_mem.py srtvtt.py sprite.py
generator get-pip.py process_count.txt`.

## Transcode limit

`MAX_TRANSCODE_FILES=4` (default): at most 4 files transcode at once, GPU and CPU together
(statuses 11 + 21). A MySQL lock (`GET_LOCK('transcoder_slots')`) keeps the GPU and CPU managers
from both taking the last slot. When the limit holds files back, `transcoding.log` gets:

    [gpu] Max file limit reached: 4/4 files transcoding (MAX_TRANSCODE_FILES). 3 file(s) waiting in queue.
    [gpu] Slot free after 412s, resuming

The message repeats every `LIMIT_LOG_EVERY` seconds (300) while files wait. Each worker's own cap
(`GPU_JOBS_PER_GPU`, `CPU_JOBS`) still applies under the shared limit.

## CPU transcoding speed

- Deinterlacing only runs when ffprobe reports an interlaced source, and only once per job.
- `CPU_MODE=single`: one ffmpeg decodes the source once and splits it to every rendition.
- `CPU_MODE=parallel`: one ffmpeg per rendition runs at the same time; `CPU_THREADS` cores are
  shared by pixel count (on 32 cores: 360p 2, 720p 6, 900p 10, 1080p 14).
- `CPU_MODE=chunked`: like chunked_encode.sh. The video is cut into ~`CPU_CHUNK_SECONDS` chunks
  (a whole number of GOPs), every chunk x rendition is encoded at the same time with two-pass x264
  (`CPU_TWO_PASS`, `CPU_CHUNK_THREADS` threads each, peaks up to `CPU_PEAK_RATIO` x the bitrate),
  audio is encoded once per bitrate, and each rendition is joined into the usual `<entryid>_<vbr>.mp4`.
  Each chunk decodes from the source with a frame-exact seek, so open-GOP sources lose no frames.
  Fastest on 32+ cores and for long files. Code: `chunked.py`.
- `CPU_MODE=auto` (default): parallel on 16+ cores, single below (never chunked).
- Two-pass (`CPU_TWO_PASS=true`, default) applies to every CPU mode. In single and parallel mode
  each rendition runs pass 1 (stats only, report `<entryid>[_<vbr>]_pass1.log`) then pass 2 (the MP4),
  renditions still side by side; stats files live in `LOCAL_WORK_DIR/<entryid>/2pass/`. Average =
  ladder bitrate, peaks up to `CPU_PEAK_RATIO` x. The dashboard counts each pass as half the progress.
  Check a file with `strings x.mp4 | grep -o "rc=[a-z0-9]*"`: `rc=2pass`; one-pass shows `rc=cbr`.
- `CPU_CRF=21` switches the ladder to capped CRF: same max bitrate, better quality per bit.

## Dashboard API and error tracking

`server.py` also serves `/api/*` for the Next.js dashboard (`../transcoder-dashboard`):
`/api/stats`, `/api/jobs`, `/api/jobs/<id>`, `/api/jobs/<id>/logs`, `POST /api/jobs/<id>/retry`.
Every call needs header `X-API-Token: <API_TOKEN>` (set in `.env`).

`migrations/002_tracking.sql` adds three columns the workers fill in:
- `stage`: the step a job is on; a failed job keeps the step where it failed
- `worker`: gpu0 / gpu1 / cpu / repack / catchup
- `error_detail`: the exact error: ffmpeg's error lines, Shaka Packager output, or a Python traceback,
  plus warnings (thumbnail, subtitle, sprite). DRM keys are masked.

Intake failures (FNF, TPNM, JNF, UFT) also store a readable reason, and `finished_at` is now set.

## Webhook

Set on the dashboard's **Settings** page (saved to `settings.json`, no restart). When a job finishes
(and, if chosen, when it fails), `webhook_sender.py` POSTs it to the URL with headers
`X-Transcoder-Event`, `X-Transcoder-Delivery` and, with a secret, `X-Transcoder-Signature: sha256=<HMAC>`.
A 2xx reply confirms delivery: with "delete after delivery" on, a done job is copied to `query_status`
and removed from `query_mgr`. Other replies are retried after 1, 5, 15, 30, then every 60 minutes, and
marked `failed` after the attempt limit (Settings lists them with Resend). Jobs are queued for delivery
as they finish, so turning the webhook on never sends the existing history.

### URL per publisher ID

Settings → "URL per publisher ID" maps a `publisherID` to its own URL and signing secret. A job goes to
its publisher's URL; publishers with no row use the default URL (leave the default empty to send only
the listed publishers). A row switched off sends that publisher nothing, even with a default URL set.
The choice is made when the job finishes (a job with no URL is not queued) and again at delivery: if the
row was removed or switched off meanwhile, the delivery is marked failed with that reason, so fix the
settings and press Resend. The job page shows where its webhook goes. Example `settings.json`:

```json
{"webhook": {"enabled": true, "url": "https://cms.example.com/hooks/transcoder", "secret": "...",
  "events": ["done"], "delete_after_delivery": true, "max_attempts": 10, "timeout": 15,
  "publishers": [
    {"publisher_id": "pub_reeldrama", "name": "Reeldrama CMS", "url": "https://reeldrama.example/hook",
     "secret": "...", "enabled": true}]}}
```

`jobqueue.archive_and_delete` copies every `query_status` column (publisherID, is_mp4, is_hls, srv_id,
priority, error, is_packing, name, warning, sprite, sprite_duration ...) and updates the row in place when the
same entryid is archived again. `migrations/004_query_status_key.sql` (optional) removes old duplicates and
adds a primary key.

### AES-128 HLS encryption

A job with `"is_aes": 1` in its JSON (and no DRM) is packaged clear by Shaka, then `aes.py`
encrypts every TS / AAC segment whole (AES-128-CBC) and adds
`#EXT-X-KEY:METHOD=AES-128,URI="<AES_KEY_URI>",IV=0x...` to each media playlist (subtitles stay
clear). One random key + IV per video, kept in `AES_KEY_DIR/<entryid>.key|.iv` (mode 600) and
reused by a repackage. The webhook carries `"aes": {"method", "key_uri", "key", "iv"}`; the CMS
receiver saves the key to its own `AES_KEY_DIR` for the key server. Keys never go to logs or the
dashboard. `AES_KEY_URI` is required (`{entryid}`, `{publisherID}`); without it the job fails `PF`.
`AES_KEY_IN_HLS=true` also writes the key next to the `.m3u8` files (`AES_KEY_FILE_NAME`, default
`{entryid}.key`); with `AES_KEY_URI` empty the playlists then use that relative name. Anyone who can
fetch the playlist can then fetch the key, so protect the HLS path (e.g. CloudFront signed cookies).

### Output on an S3 mount

S3 mounts can only write a file from start to end, so ffmpeg's `+faststart` (and the packager's
and chunked mode's work files) fail there: "Unable to re-open ... output file for shifting data".
With `STAGE_OUTPUT=auto` (default) a job whose `dest_path` is on a FUSE mount that can't re-open files
(mountpoint-s3, goofys) writes its MP4s and
HLS under `LOCAL_WORK_DIR/<entryid>/`, then `storage.publish` copies them to `dest_path` (stage
"uploading" on the dashboard) and deletes the local copy. A copy error fails the job with `PF` and
the exact file and error. `always` / `never` force it on or off. An **s3fs** mount (`fuse.s3fs`)
is written directly, as s3fs can re-open and rename files (mount it with `use_cache`). Chunk work
files and two-pass stats always stay in `LOCAL_WORK_DIR`.

### Upload queue (free the CPU while copying to S3)

With staging on, a transcode or repackage ends at status **50 (Upload queued)** instead of 2:
encoding and packaging are done, the local files wait in `LOCAL_WORK_DIR/<entryid>/`, and the
CPU / GPU slot takes the next file at once. `upload_manager.py` (its own tmux pane, `UPLOAD_JOBS`
at once, default 2) moves it to **51 (Uploading)**, copies it to `dest_path`, then sets the status
and error code the job would have had (2 + `SNF`/`RD`/`SF`) and so triggers the webhook, or 5 /
`PF` with the copy errors. If the upload job crashes (database down ...) the files are kept and it
is retried, up to 3 times. `DEFER_UPLOAD=false` copies inside the transcode job as before.
Statuses 50 and 51 don't count towards `MAX_TRANSCODE_FILES`.

### Failed jobs → query_failed

`webhook_sender.py` moves failed jobs (status 5 / 404) out of `query_mgr` into `query_failed` (every
column that table has) and `query_status` (every column, error code + exact error in `warning`):
right after their webhook is delivered, or at once when no webhook is due for them. Jobs still waiting
for delivery, or whose delivery gave up, stay in `query_mgr` until sent or Resent. The same entryid
moved again updates its row. The dashboard's Failed page lists moved jobs ("Moved to query_failed")
read-only. `MOVE_FAILED=false` keeps failed jobs in `query_mgr`, where they can be retried.

`migrations/003_webhook.sql` adds `webhook_status`, `webhook_attempts`, `webhook_next_at`, `webhook_error`.

## publisherID

`/add` reads `publisherID` from the job JSON and stores it in `query_mgr.publisherID`
(empty if the CMS doesn't send it). `/status` returns it and accepts `?publisherID=` as a filter.
Run `migrations/001_add_publisher_id.sql` once before deploying.

## Settings you will touch

All in `.env` (see `.env.example`): `DB_PASSWORD`, `GPUS`, `GPU_JOBS_PER_GPU`, `CPU_JOBS`,
`CPU_PRESET`, `FORCE_CPU=true` (no-GPU server or GPU down), `IDLE_SLEEP`.
