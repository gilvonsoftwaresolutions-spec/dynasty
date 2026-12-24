-- Task 1, Module 01 (the only module that may write these tables).
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Staff types are listed so that invitations (task 6) can use this table. Registration refuses them.
  account_type  text NOT NULL CHECK (account_type IN
                  ('customer', 'rider', 'driver', 'restaurant', 'admin', 'ops', 'finance', 'support')),
  -- Stored in lower case, so one address cannot be registered twice with different letters.
  email         text UNIQUE CHECK (email = lower(email) AND length(email) <= 254),
  -- International format only, so one number cannot be registered twice written differently.
  phone         text UNIQUE CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  password_hash text NOT NULL,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_or_phone CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

-- One row for each login attempt. What was typed is not kept.
CREATE TABLE login_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Empty when no account matched.
  user_id    uuid REFERENCES users (id),
  outcome    text NOT NULL CHECK (outcome IN
               ('success', 'unknown_user', 'wrong_password', 'account_suspended', 'account_deleted')),
  ip_address text,
  user_agent text CHECK (length(user_agent) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX login_events_user_id ON login_events (user_id, created_at);
