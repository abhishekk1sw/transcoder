-- Webhook delivery tracking (run once, before deploying this version).
--   webhook_status    '' = not sent (webhook off when the job finished), pending, sent, failed (gave up)
--   webhook_attempts  delivery attempts so far
--   webhook_next_at   earliest time of the next attempt (NULL = now)
--   webhook_error     last delivery error (HTTP status + response, or the network error)
ALTER TABLE query_mgr
    ADD COLUMN webhook_status VARCHAR(16) NOT NULL DEFAULT '',
    ADD COLUMN webhook_attempts INT NOT NULL DEFAULT 0,
    ADD COLUMN webhook_next_at DATETIME NULL,
    ADD COLUMN webhook_error TEXT NULL;
CREATE INDEX idx_query_mgr_webhook ON query_mgr (webhook_status, webhook_next_at);
