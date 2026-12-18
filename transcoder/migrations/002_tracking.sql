-- Tracking columns for the dashboard (run once, before deploying this version).
--   stage         current pipeline step: transcoding, thumbnail, subtitles, packaging, sprite, done, failed
--   worker        where it ran: gpu0, gpu1, cpu, repack, catchup
--   error_detail  the actual error text (ffmpeg / packager output, or a Python traceback)
ALTER TABLE query_mgr
    ADD COLUMN stage VARCHAR(32) NOT NULL DEFAULT '',
    ADD COLUMN worker VARCHAR(16) NOT NULL DEFAULT '',
    ADD COLUMN error_detail TEXT NULL;
