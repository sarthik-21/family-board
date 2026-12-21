-- Yearly vision board / goals
-- member_id NULL = the shared family board
CREATE TABLE goal_categories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  year       INTEGER NOT NULL,
  member_id  INTEGER REFERENCES members(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE goals (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id  INTEGER NOT NULL REFERENCES goal_categories(id) ON DELETE CASCADE,
  text         TEXT NOT NULL,
  target_month TEXT,                 -- 'Jan'..'Dec' or NULL = any time
  pct          INTEGER NOT NULL DEFAULT 0 CHECK (pct BETWEEN 0 AND 100),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Family goals: each member's share (%) of the effort
CREATE TABLE goal_contributions (
  goal_id   INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  pct       INTEGER NOT NULL CHECK (pct BETWEEN 0 AND 100),
  PRIMARY KEY (goal_id, member_id)
);

CREATE INDEX idx_goal_categories_year ON goal_categories (year, member_id);
CREATE INDEX idx_goals_category ON goals (category_id);
