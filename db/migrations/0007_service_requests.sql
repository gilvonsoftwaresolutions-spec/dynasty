-- Task 41, Module 06 (the only module that may write this table).
CREATE TABLE service_requests (
  id           uuid PRIMARY KEY,
  -- No foreign keys: the users and quotes tables belong to other modules.
  customer_id  uuid NOT NULL,
  service_type text NOT NULL CHECK (service_type IN ('parcel', 'food', 'ride')),
  -- Changed only by the state machine (task 43), which also owns the list of allowed values.
  status       text NOT NULL DEFAULT 'pending_payment',
  -- One request for each quote, even when two requests arrive at the same moment.
  quote_id     uuid NOT NULL UNIQUE,
  -- Whole Kenyan shillings, exactly as quoted.
  amount       integer NOT NULL CHECK (amount >= 0),
  promo_code   text,
  -- For the version check between two status changes (task 43).
  version      integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX service_requests_customer_id ON service_requests (customer_id, created_at);
