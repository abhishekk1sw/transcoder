# PlanetOTT Transcoder dashboard (Next.js 14)

Shows every job in `query_mgr` live: queues, the shared transcode limit, running jobs with
progress, GPU / CPU / memory / disk, which services are up, and for any failure the **exact error**
(the ffmpeg, Shaka Packager or Python output) with the full logs.

Left sidebar navigation, light / dark / system theme (top right, remembered per browser), a global
search (press `/`, type an entry ID to open it), and a collapsible sidebar. Works on phones (menu button).

| Page | What it shows |
|---|---|
| `/` Overview | alerts (services down, webhooks that gave up, full disk), KPI cards, 7/14/30-day throughput chart (done vs failed, hours of video), worker slots per queue, running jobs, recent failures, server health |
| `/jobs` | tabs with counts (Running / Queued / Failed / Done), search, publisher, result code, column chooser, page size, select rows to **Retry**, **Resend webhook** or **Copy IDs** |
| `/jobs/<entryid>` | summary cards, pipeline step it is on (or failed at), exact error, tabs: Details (timeline, source, renditions), Logs (live ffmpeg / packager), Webhook (route, URL, Send now); Retry |
| `/webhooks` | webhook on/off, waiting and gave-up deliveries with last error, Resend / Resend all, sample payload |
| `/system` | CPU load, memory, disks, each GPU (NVENC / NVDEC / memory / temperature), every service with its PID |
| `/settings` | Webhook (editable: default URL, per-publisher URLs + secrets, events, retries, cleanup, Send test) and read-only Encoding, Storage & upload, Encryption values from the server's `.env` |
| `/login` | sign-in page; **Log out** is in the user menu at the top right |

The Overview chart reads `GET /api/history?days=14` and the read-only settings read `GET /api/config`
(no secrets), both added to `transcoder/api.py` with this version: update the transcoder too.

The browser only talks to this app. Its `/api/transcoder/*` route forwards to the transcoder's
`/api/*` with the token, so `TRANSCODER_API_TOKEN` never reaches the browser.

## Setup

Needs Node 18.17+ on any machine that can reach the transcoder's port 8000.

```bash
cp .env.example .env.local      # set the API URL, the same token as API_TOKEN in transcoder/.env, and a login
npm ci                          # or: npm install
npm run build
npm start                       # http://<server>:3100
```

Keep it running with pm2:

```bash
npm i -g pm2 && pm2 start npm --name transcoder-dashboard -- start && pm2 save
```

## Security

- Set `DASHBOARD_USER` / `DASHBOARD_PASSWORD`: the dashboard can retry jobs and change the webhook. Login uses a
  signed, HttpOnly session cookie (12 hours; `Secure` behind HTTPS); **Log out** clears it. Set `DASHBOARD_SECRET`
  to keep sessions across password changes.
- Set `API_TOKEN` in `transcoder/.env`; without it anyone reaching port 8000 can read `/api/*`.
- DRM keys are masked (`key=***`) in errors and logs; key ids stay visible.
