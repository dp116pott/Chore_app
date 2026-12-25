-- Joining a household now needs the admin's approval.
-- A sign-up is held here (with its password hash) until the admin approves it, which creates the user,
-- or denies it. Someone who was denied can ask again later.
BEGIN;

CREATE TABLE join_requests (
  id SERIAL PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ,
  responded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL -- the account created on approval
);

-- Only one waiting request per user ID in a household
CREATE UNIQUE INDEX join_requests_one_pending
  ON join_requests (household_id, lower(username))
  WHERE status = 'pending';

COMMIT;
