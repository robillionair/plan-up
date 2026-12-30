-- Plan Up profile fields (2026-12-31): optional public bio card.
-- All optional; only shown to others if the user fills them in.
ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN age INTEGER;
ALTER TABLE users ADD COLUMN instagram TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN city TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN interests TEXT NOT NULL DEFAULT '';
