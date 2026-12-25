-- Undo for dismissed chores: remember what a chore was worth, and whether it was on the bounty board,
-- so restoring it puts it back exactly as it was.
BEGIN;

ALTER TABLE assignments
  ADD COLUMN points_before_dismiss INTEGER,
  ADD COLUMN on_board_before_dismiss BOOLEAN;

COMMIT;
