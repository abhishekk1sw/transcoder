// Example of what a webhook endpoint receives (shown on the Webhook deliveries page).
export const SAMPLE = `POST <your URL>
Content-Type: application/json
X-Transcoder-Event: job.done            (job.failed, job.test)
X-Transcoder-Delivery: rd_q_3nae2k0c-1  (entry id - attempt)
X-Transcoder-Signature: sha256=<HMAC-SHA256 of the raw body with your secret>

{
  "event": "job.done",
  "sent_at": "2026-12-18T10:14:37+00:00",
  "entryid": "rd_q_3nae2k0c",
  "status": 2,
  "error": "SNF",
  "error_detail": null,
  "publisherID": "pub_reeldrama",
  "srv_id": "srv1",
  "name": "Episode 1",
  "duration": 1520.4,
  "worker": "cpu",
  "stage": "done",
  "created_at": "2026-12-18 15:44:13",
  "started_at": "15:44:16",
  "finished_at": "15:59:25",
  "is_packing": 0,
  "sprite_frame": 100,
  "sprite_duration": 15,
  "drm": false,
  "output": {
    "hls": "/dest/hls/rd_q_3nae2k0c/a.m3u8",
    "renditions": [{ "vbr": 4200, "width": 1920, "height": 1080,
                     "mp4": "/dest/mp4/rd_q_3nae2k0c_4200.mp4" }],
    "thumbnail": "/thumbs/rd_q_3nae2k0c.jpg",
    "sprite": { "path": "/sprites/rd_q_3nae2k0c.webp", "frames": 100, "interval": 15 }
  }
}`;
