-- Save each assignment's points when it's created, so changing a chore's points later
-- doesn't rewrite past scores.
BEGIN;

ALTER TABLE assignments ADD COLUMN points INT;

UPDATE assignments a SET points = c.points FROM chores c WHERE c.id = a.chore_id;

ALTER TABLE assignments ALTER COLUMN points SET NOT NULL;

COMMIT;
