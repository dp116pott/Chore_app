-- Give each household its own chores, and track whether its admin has finished house setup.
BEGIN;

ALTER TABLE chores ADD COLUMN IF NOT EXISTS household_id INTEGER REFERENCES households(id);

-- Existing chores belong to the first household
UPDATE chores
SET household_id = (SELECT MIN(id) FROM households)
WHERE household_id IS NULL;

ALTER TABLE chores ALTER COLUMN household_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS chores_household_id_idx ON chores (household_id);

-- New households start with setup_done = false; ones that already exist are treated as set up
ALTER TABLE households ADD COLUMN IF NOT EXISTS setup_done BOOLEAN;
UPDATE households SET setup_done = TRUE WHERE setup_done IS NULL;
ALTER TABLE households ALTER COLUMN setup_done SET DEFAULT FALSE;
ALTER TABLE households ALTER COLUMN setup_done SET NOT NULL;

COMMIT;
