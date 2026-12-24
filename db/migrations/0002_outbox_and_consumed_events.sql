-- Task 220, Module 22. Events are written here in the same transaction as the change they describe.
CREATE TABLE outbox_events (
  id             uuid PRIMARY KEY,
  seq            bigint GENERATED ALWAYS AS IDENTITY,
  type           text NOT NULL,
  version        integer NOT NULL CHECK (version > 0),
  occurred_at    timestamptz NOT NULL,
  correlation_id text,
  payload        jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  published_at   timestamptz
);

CREATE INDEX outbox_events_unpublished ON outbox_events (seq) WHERE published_at IS NULL;

-- One row for each event a consumer has finished, so a repeated delivery does nothing.
CREATE TABLE consumed_events (
  consumer    text NOT NULL,
  event_id    uuid NOT NULL,
  consumed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);
