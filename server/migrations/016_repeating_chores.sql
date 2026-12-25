-- Chores repeat on their schedule once the admin has assigned them.
--   repeat_from      the date the schedule counts from (the due date the admin picked)
--   repeat_next      due date of the next one to create; NULL means the chore isn't repeating
--   repeat_to_board  whether repeats go to the bounty board instead of being assigned
BEGIN;

ALTER TABLE chores
  ADD COLUMN IF NOT EXISTS repeat_from DATE,
  ADD COLUMN IF NOT EXISTS repeat_next DATE,
  ADD COLUMN IF NOT EXISTS repeat_to_board BOOLEAN NOT NULL DEFAULT FALSE;

COMMIT;
