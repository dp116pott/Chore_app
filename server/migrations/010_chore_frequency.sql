-- How often each chore is done. A chore can't have two assignments due within one period of each
-- other (checked by the server), which replaces the flat "one copy on the bounty board" rule.
BEGIN;

ALTER TABLE chores ADD COLUMN IF NOT EXISTS frequency TEXT NOT NULL DEFAULT 'weekly';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chores_frequency_check') THEN
    ALTER TABLE chores ADD CONSTRAINT chores_frequency_check
      CHECK (frequency IN ('daily', 'weekly', 'biweekly', 'monthly'));
  END IF;
END $$;

DROP INDEX IF EXISTS assignments_one_open_bounty_per_chore;

COMMIT;
