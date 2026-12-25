-- Bounty board and swaps.
-- A chore on the board is either dropped (still assigned to the person who dropped it until
-- someone picks it up) or open (posted with nobody assigned). Swaps trade two open chores
-- between housemates once the other person accepts.
BEGIN;

ALTER TABLE assignments ALTER COLUMN assigned_to DROP NOT NULL;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS on_board BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS dropped_by INTEGER REFERENCES users(id);
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS posted_at TIMESTAMPTZ;

DO $$
BEGIN
  -- Only chores on the board may have nobody assigned
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assignments_owner_check') THEN
    ALTER TABLE assignments ADD CONSTRAINT assignments_owner_check
      CHECK (assigned_to IS NOT NULL OR on_board);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS swap_requests (
  id             SERIAL PRIMARY KEY,
  offer_id       INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE, -- requester's chore
  want_id        INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE, -- the other person's chore
  requested_by   INTEGER NOT NULL REFERENCES users(id),
  requested_to   INTEGER NOT NULL REFERENCES users(id),
  status         TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at   TIMESTAMPTZ
);

-- One pending request per pair of chores
CREATE UNIQUE INDEX IF NOT EXISTS swap_requests_pending_pair
  ON swap_requests (offer_id, want_id) WHERE status = 'pending';

COMMIT;
