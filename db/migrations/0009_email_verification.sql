-- Task 2, Module 01 (the only module that may write these).
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;

CREATE TABLE verification_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id),
  -- Tasks 3 and 4 add their purposes to this list.
  purpose    text NOT NULL CHECK (purpose IN ('email_verify')),
  -- Where the code was sent, so that it cannot confirm an address the user changed to later.
  sent_to    text NOT NULL,
  -- A salted, slow hash. The code itself is never stored.
  token_hash text NOT NULL,
  attempts   integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL,
  -- Set when the code is used, or replaced by a newer one.
  closed_at  timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Only the newest code of each kind can be open.
CREATE UNIQUE INDEX verification_tokens_open ON verification_tokens (user_id, purpose)
  WHERE closed_at IS NULL;
CREATE INDEX verification_tokens_recent ON verification_tokens (user_id, purpose, created_at);
