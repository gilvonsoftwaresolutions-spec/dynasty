-- Task 8, Module 01 (the only module that may write this table).
-- The second sign-in factor of staff: one row for each person who started setting it up.
CREATE TABLE user_mfa (
  user_id              uuid PRIMARY KEY REFERENCES users (id),
  -- The authenticator secret, encrypted with a key that is not in the database.
  secret_encrypted     text NOT NULL,
  -- Keyed hashes of the recovery codes not yet used. A used code is removed.
  recovery_code_hashes text[] NOT NULL,
  -- Null until the first correct code from the authenticator app.
  confirmed_at         timestamptz,
  -- Before that: the session that was given the secret, the only one that may confirm it.
  pending_session_id   uuid,
  -- The time step of the last accepted code, so that no code is accepted twice.
  last_used_step       bigint,
  -- refresh_tokens.family_id of the sessions that gave the second factor.
  verified_sessions    uuid[] NOT NULL DEFAULT '{}',
  failed_attempts      integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

-- Enrolment is for staff, like verification (seeded by 0014).
INSERT INTO permissions (code, method, path, any_signed_in)
VALUES ('postAuthMfaEnrol', 'POST', '/auth/mfa/enrol', false);
INSERT INTO role_permissions (role_code, permission_code)
SELECT code, 'postAuthMfaEnrol' FROM roles WHERE is_staff;
