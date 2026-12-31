-- Plan Up v4b (2026-12-31): profile avatars + plan covers + image uploads.
-- Uploads: client resizes/compresses to a small JPEG (<=180 KB decoded);
-- stored as base64 chunks in D1 (R2 is not enabled on the account).
ALTER TABLE users ADD COLUMN avatar_preset TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT '';
ALTER TABLE plans ADD COLUMN cover_preset TEXT NOT NULL DEFAULT '';
ALTER TABLE plans ADD COLUMN cover_url TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS images (
  id TEXT PRIMARY KEY,
  owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  storage TEXT NOT NULL DEFAULT 'd1',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS image_chunks (
  image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  b64 TEXT NOT NULL,
  PRIMARY KEY (image_id, idx)
);
ALTER TABLE plans ADD COLUMN auto_accept INTEGER NOT NULL DEFAULT 0;
