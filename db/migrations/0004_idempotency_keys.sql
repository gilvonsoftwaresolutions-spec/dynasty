-- Task 222, Module 22. One row for each request that must not be carried out twice.
CREATE TABLE idempotency_keys (
  -- What the key belongs to (address and caller), so two callers can never share a key.
  scope        text NOT NULL,
  key          text NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
  -- Fingerprint of what was asked, to refuse the same key used for something else.
  request_hash text,
  -- The first answer. Empty when the operation returned nothing.
  response     json,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  PRIMARY KEY (scope, key)
);
