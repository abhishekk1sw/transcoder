-- OPTIONAL. The code keeps one query_status row per entryid without this (it updates an
-- existing row instead of inserting). Run it to also clean up duplicate rows left by older
-- versions and let MySQL enforce one row per entryid.
--
-- 1. Does query_status already have a key on entryid?  (a row back = yes: stop here)
SHOW INDEX FROM query_status WHERE Column_name = 'entryid';

-- 2. How many duplicates are there?
SELECT COUNT(*) AS duplicated_entryids FROM (
    SELECT entryid FROM query_status GROUP BY entryid HAVING COUNT(*) > 1) d;

-- 3. Rebuild with a primary key, keeping one row per entryid (the latest finished_at).
--    The old table is kept as query_status_old until you drop it.
CREATE TABLE query_status_new LIKE query_status;
ALTER TABLE query_status_new ADD PRIMARY KEY (entryid);
INSERT IGNORE INTO query_status_new SELECT * FROM query_status ORDER BY finished_at DESC;
RENAME TABLE query_status TO query_status_old, query_status_new TO query_status;
-- after checking:  DROP TABLE query_status_old;
