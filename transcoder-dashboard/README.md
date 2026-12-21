# Transcoder dashboard (Next.js 14)

Shows every job in `query_mgr` live: queues, the shared transcode limit, running jobs with
progress, GPU / CPU / memory / disk, which services are up, and for any failure the **exact error**
(the ffmpeg, Shaka Packager or Python output) with the full logs.

| Page | What it shows |
|---|---|
| `/` | counts, limit (x / 4), running jobs with progress, recent failures, workers, GPU, server, services |
| `/jobs` | every job, filter by Running / Queued / Failed / Done, search entry id or name, publisherID, result code |
| `/jobs/<entryid>` | pipeline step it is on (or failed at), exact error, source + renditions, live ffmpeg / packager logs, Retry, webhook status + Send now |
| `/settings` | default webhook URL, a URL + secret per publisher ID, events, delete after delivery, Send test, deliveries waiting or failed |
| `/login` | login page; **Log out** sits at the top right |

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
