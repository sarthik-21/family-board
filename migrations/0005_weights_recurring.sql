-- Goals: the % is the goal's weight within its category; completion is a separate tick
ALTER TABLE goals RENAME COLUMN pct TO weight;
ALTER TABLE goals ADD COLUMN done INTEGER NOT NULL DEFAULT 0;
UPDATE goals SET done = 1 WHERE weight >= 100;

-- Recurring events: each occurrence is its own row sharing a series_id; repeat = JSON rule
ALTER TABLE events ADD COLUMN series_id TEXT;
ALTER TABLE events ADD COLUMN repeat TEXT;
CREATE INDEX idx_events_series ON events (series_id, start_at);

-- Kid tasks can stop on a date (inclusive, Melbourne YYYY-MM-DD); NULL = forever
ALTER TABLE tasks ADD COLUMN end_date TEXT;
