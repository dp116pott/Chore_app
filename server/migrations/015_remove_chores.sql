-- Deleting chores. A deleted chore is kept (so the history still shows what was done and points stay the same),
-- but it can't be assigned any more and its name can be used again.
BEGIN;

ALTER TABLE chores ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;

COMMIT;
