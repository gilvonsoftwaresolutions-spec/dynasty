-- Task 4, Module 01 (the only module that may write these).
ALTER TABLE verification_tokens DROP CONSTRAINT verification_tokens_purpose_check;
ALTER TABLE verification_tokens ADD CONSTRAINT verification_tokens_purpose_check
  CHECK (purpose IN ('email_verify', 'phone_verify', 'password_reset'));

-- One row for each refresh token. Task 4 only revokes them; task 5 creates and rotates them.
CREATE TABLE refresh_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id),
  -- One signed-in session. A rotated token keeps the family of the one it replaces.
  family_id  uuid NOT NULL,
  -- A hash. The token itself is never stored.
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX refresh_tokens_user_id ON refresh_tokens (user_id);
