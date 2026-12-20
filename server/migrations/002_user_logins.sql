-- Give each user a login ID (unique within their household) and a password hash.
BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;

-- Default user IDs: lowercase first name, e.g. "dylan"
UPDATE users SET username = lower(split_part(name, ' ', 1)) WHERE username IS NULL;

ALTER TABLE users ALTER COLUMN username SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_household_username_key
  ON users (household_id, lower(username));

COMMIT;
