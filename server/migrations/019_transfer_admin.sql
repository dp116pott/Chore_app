-- The admin can hand the role to another household member.
BEGIN;

-- Never more than one current admin per household, whatever the server does
CREATE UNIQUE INDEX IF NOT EXISTS users_one_admin_per_household
  ON users (household_id)
  WHERE role = 'admin' AND removed_at IS NULL;

-- New inbox notification kind:
--   made_admin     to the new admin, when the previous one hands the role over
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('pickup', 'due_soon', 'overdue', 'overdue_admin', 'dismissed', 'made_admin'));

COMMIT;
