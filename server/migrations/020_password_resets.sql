-- One-time codes the admin gives a member who has forgotten their password. Each one lasts an hour.
-- Only a SHA-256 hash of the code is stored, so a leaked copy of this table can't be used to reset a password.
BEGIN;

CREATE TABLE password_resets (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, -- so only one active code per person
  code_hash TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, -- the admin who made it
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

COMMIT;
