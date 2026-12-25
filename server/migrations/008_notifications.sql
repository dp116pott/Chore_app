-- Inbox notifications, e.g. "Ben picked up the Trash you dropped".
BEGIN;

CREATE TABLE IF NOT EXISTS notifications (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,     -- who it's for
  kind           TEXT NOT NULL CHECK (kind IN ('pickup')),
  actor_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,             -- who did it
  assignment_id  INTEGER REFERENCES assignments(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at        TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, created_at DESC);

COMMIT;
