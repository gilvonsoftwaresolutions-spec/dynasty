-- Task 44, Module 06 (the only module whose changes may write this table).
-- Every status a request has had. Triggers write it, so no change of status can be saved without
-- its row: not from the services, the worker, an earlier release or a statement typed by hand.
-- Requests that already exist get rows from their next change on; the past is not guessed.
CREATE TABLE service_request_status_history (
  request_id  uuid NOT NULL REFERENCES service_requests (id),
  -- service_requests.version after the change: 1 is the creation.
  version     integer NOT NULL,
  -- Empty for the creation. The allowed values are those of service_requests.status.
  from_status text,
  to_status   text NOT NULL,
  -- The user who did it. Empty when the system did. No foreign key: users belong to Module 01.
  changed_by  uuid,
  changed_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (request_id, version),
  CONSTRAINT service_request_status_history_is_a_change
    CHECK (from_status IS DISTINCT FROM to_status)
);

CREATE FUNCTION service_requests_record_status() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous text;
  actor uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- A request is created by its customer.
    actor := NEW.customer_id;
  ELSE
    previous := OLD.status;
    -- Set by the status store for this transaction. Empty means the system.
    actor := nullif(current_setting('dm.status_changed_by', true), '')::uuid;
  END IF;
  EXECUTE format(
    'INSERT INTO %I.service_request_status_history
       (request_id, version, from_status, to_status, changed_by) VALUES ($1, $2, $3, $4, $5)',
    TG_TABLE_SCHEMA)
    USING NEW.id, NEW.version, previous, NEW.status, actor;
  RETURN NULL;
END
$$;

CREATE TRIGGER service_requests_record_creation AFTER INSERT ON service_requests
  FOR EACH ROW EXECUTE FUNCTION service_requests_record_status();

CREATE TRIGGER service_requests_record_change AFTER UPDATE ON service_requests
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION service_requests_record_status();

-- Append-only: what was written stays.
CREATE FUNCTION service_request_status_history_refuse() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The status history can only be added to';
END
$$;

CREATE TRIGGER service_request_status_history_keep_rows
  BEFORE UPDATE OR DELETE ON service_request_status_history
  FOR EACH ROW EXECUTE FUNCTION service_request_status_history_refuse();

CREATE TRIGGER service_request_status_history_keep_table
  BEFORE TRUNCATE ON service_request_status_history
  FOR EACH STATEMENT EXECUTE FUNCTION service_request_status_history_refuse();
