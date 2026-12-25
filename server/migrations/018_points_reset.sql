-- Household points can reset on a schedule the admin picks, or never (the default).
--   points_reset       how often, or NULL for never
--   points_reset_from  the first reset date the admin picked; the schedule counts from it
--   points_reset_next  the next reset date
--   points_since       the latest reset that has happened: only chores finished since then count.
--                      NULL means points have never been reset. No history is deleted.
BEGIN;

ALTER TABLE households
  ADD COLUMN IF NOT EXISTS points_reset TEXT
    CHECK (points_reset IN ('daily', 'weekly', 'biweekly', 'monthly')),
  ADD COLUMN IF NOT EXISTS points_reset_from DATE,
  ADD COLUMN IF NOT EXISTS points_reset_next DATE,
  ADD COLUMN IF NOT EXISTS points_since DATE;

COMMIT;
