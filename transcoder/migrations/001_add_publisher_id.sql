-- Adds publisherID to query_mgr (run once, before deploying this version).
-- Change VARCHAR(64) if your publisher ids are longer.
ALTER TABLE query_mgr ADD COLUMN publisherID VARCHAR(64) NOT NULL DEFAULT '' AFTER srv_id;
CREATE INDEX idx_query_mgr_publisherID ON query_mgr (publisherID);
