-- Each member's ideal 24h day: blocks (sleep, free, office, development...) + how development hours map to goal categories (JSON)
CREATE TABLE day_plans (
  member_id  INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  plan       TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
