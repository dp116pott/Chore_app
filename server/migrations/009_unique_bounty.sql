-- The bounty board can hold only one open copy of each chore.
BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS assignments_one_open_bounty_per_chore
  ON assignments (chore_id)
  WHERE on_board AND completed_by IS NULL;

COMMIT;
