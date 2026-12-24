-- Task 9, Module 01 (the only module that may write this table).
-- Which phone gets the push messages of an account. One row for each signed-in session that
-- registered a phone; a row is used only while that session is live (see DeviceDirectory).
CREATE TABLE device_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id),
  -- refresh_tokens.family_id. Not a foreign key: a family has one row for each renewal.
  session_id uuid NOT NULL,
  token      text NOT NULL CHECK (length(token) BETWEEN 1 AND 4096),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT device_tokens_session_id_key UNIQUE (session_id)
);

-- One phone belongs to one account. Indexed by a digest: a long token does not fit in an index.
CREATE UNIQUE INDEX device_tokens_token_key ON device_tokens (md5(token));
CREATE INDEX device_tokens_user_id ON device_tokens (user_id);
