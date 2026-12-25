-- Removing members, chore reminders, and dismissing overdue chores.
BEGIN;

-- Removed members are kept (so chore history still shows who did what), but can't log in or get chores.
ALTER TABLE users ADD COLUMN removed_at TIMESTAMPTZ;
-- Their user ID becomes free for someone else in the household
DROP INDEX users_household_username_key;
CREATE UNIQUE INDEX users_household_username_key
  ON users (household_id, lower(username))
  WHERE removed_at IS NULL;

-- An admin can dismiss an overdue chore: it's closed, worth 0 points, and nobody gets credit.
ALTER TABLE assignments
  ADD COLUMN dismissed_at TIMESTAMPTZ,
  ADD COLUMN dismissed_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
-- An unassigned bounty can be dismissed too, so it no longer has to have an owner or be on the board
ALTER TABLE assignments DROP CONSTRAINT assignments_owner_check;
ALTER TABLE assignments ADD CONSTRAINT assignments_owner_check
  CHECK (assigned_to IS NOT NULL OR on_board OR dismissed_at IS NOT NULL);

-- New inbox notification kinds:
--   due_soon       to the assignee, the day before and the day a chore is due
--   overdue        to the assignee, once a chore is past its due date
--   overdue_admin  to the admin, once a chore is past its due date (with a Dismiss option)
--   dismissed      to the assignee, when the admin dismisses their chore
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('pickup', 'due_soon', 'overdue', 'overdue_admin', 'dismissed'));

-- Each reminder is sent at most once per person per chore
CREATE UNIQUE INDEX notifications_one_reminder
  ON notifications (user_id, kind, assignment_id)
  WHERE kind IN ('due_soon', 'overdue', 'overdue_admin');

COMMIT;
