-- Plan-creation taxonomy: category + subtype, reports, blocks.
ALTER TABLE plans ADD COLUMN subcategory TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS plan_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL,
  reporter_user_id INTEGER,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_user_id INTEGER NOT NULL,
  blocked_user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_user_id, blocked_user_id)
);
