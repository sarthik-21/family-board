-- Family Board schema
CREATE TABLE members (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  avatar     TEXT NOT NULL DEFAULT '🙂',
  colour     TEXT NOT NULL DEFAULT '#6c8cff',
  role       TEXT NOT NULL CHECK (role IN ('parent', 'kid')),
  email      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- days: comma list of weekdays, 0=Sun..6=Sat
CREATE TABLE tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  icon        TEXT NOT NULL DEFAULT '⭐',
  stars       INTEGER NOT NULL DEFAULT 1,
  days        TEXT NOT NULL DEFAULT '0,1,2,3,4,5,6',
  time_of_day TEXT NOT NULL DEFAULT 'anytime' CHECK (time_of_day IN ('morning', 'afternoon', 'evening', 'anytime')),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- date = local (Melbourne) date YYYY-MM-DD; stars snapshotted at completion
CREATE TABLE task_completions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id      INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  date         TEXT NOT NULL,
  stars        INTEGER NOT NULL,
  completed_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (task_id, date)
);

CREATE TABLE rewards (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  icon       TEXT NOT NULL DEFAULT '🎁',
  cost       INTEGER NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE redemptions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  reward_id   INTEGER NOT NULL REFERENCES rewards(id),
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  cost        INTEGER NOT NULL,
  redeemed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- start_at / end_at stored as UTC ISO strings
CREATE TABLE events (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  title              TEXT NOT NULL,
  notes              TEXT,
  start_at           TEXT NOT NULL,
  end_at             TEXT,
  all_day            INTEGER NOT NULL DEFAULT 0,
  remind_minutes     INTEGER,            -- NULL = no reminder
  reminder_sent_at   TEXT,
  reminder_attempts  INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_completions_member_date ON task_completions (member_id, date);
CREATE INDEX idx_events_start ON events (start_at);
CREATE INDEX idx_events_reminder ON events (reminder_sent_at, remind_minutes);
