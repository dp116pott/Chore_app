-- Add households and link each user to one.
BEGIN;

CREATE TABLE IF NOT EXISTS households (
  id   SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);

-- Put the existing housemates into a first household
INSERT INTO households (name)
SELECT 'Our House'
WHERE NOT EXISTS (SELECT 1 FROM households);

ALTER TABLE users ADD COLUMN IF NOT EXISTS household_id INTEGER REFERENCES households(id);

UPDATE users
SET household_id = (SELECT MIN(id) FROM households)
WHERE household_id IS NULL;

ALTER TABLE users ALTER COLUMN household_id SET NOT NULL;

COMMIT;
