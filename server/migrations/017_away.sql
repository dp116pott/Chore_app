-- Members can mark themselves away from a date until they remove the marker. NULL means not away.
BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS away_from DATE;

COMMIT;
