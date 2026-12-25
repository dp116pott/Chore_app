-- Record when each assignment was finished, so the app can spot chores that are often late.
-- Assignments finished before this migration have no time recorded (NULL).
BEGIN;

ALTER TABLE assignments ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

COMMIT;
