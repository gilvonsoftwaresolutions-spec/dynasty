-- Task 215, Module 21 (the only module whose changes may write these tables).
-- audit_log: who did what, for staff. activity_log: what happened on one user's account.
CREATE TABLE audit_log (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Keeps the order of entries made at the same moment.
  seq            bigint GENERATED ALWAYS AS IDENTITY,
  occurred_at    timestamptz NOT NULL,
  recorded_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Who did it. Empty when the system did, or the source does not say. No foreign key: users
  -- belong to Module 01.
  actor_id       uuid,
  action         text NOT NULL,
  entity_type    text NOT NULL,
  entity_id      text NOT NULL,
  -- Secrets and personal data are removed by the code before they arrive here.
  before         jsonb,
  after          jsonb,
  correlation_id text,
  -- What caused the entry, such as an event id. The same source is recorded once.
  source_id      uuid,
  CONSTRAINT audit_log_source_id_key UNIQUE (source_id),
  CONSTRAINT audit_log_action_valid
    CHECK (action ~ '^[a-z][a-z0-9_.]*$' AND length(action) <= 100),
  CONSTRAINT audit_log_entity_type_valid
    CHECK (entity_type ~ '^[a-z][a-z0-9_]*$' AND length(entity_type) <= 100),
  CONSTRAINT audit_log_entity_id_valid CHECK (length(entity_id) BETWEEN 1 AND 200),
  CONSTRAINT audit_log_before_is_object CHECK (jsonb_typeof(before) = 'object'),
  CONSTRAINT audit_log_after_is_object CHECK (jsonb_typeof(after) = 'object')
);

CREATE INDEX audit_log_newest ON audit_log (occurred_at DESC, seq DESC);
CREATE INDEX audit_log_actor ON audit_log (actor_id, occurred_at DESC, seq DESC);
CREATE INDEX audit_log_entity ON audit_log (entity_type, entity_id, occurred_at DESC, seq DESC);
CREATE INDEX audit_log_action ON audit_log (action, occurred_at DESC, seq DESC);

CREATE TABLE activity_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Whose history this is. The entry is shown to this user, so it names nobody else.
  user_id     uuid NOT NULL,
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text NOT NULL,
  details     jsonb,
  source_id   uuid,
  CONSTRAINT activity_log_source_user_key UNIQUE (source_id, user_id),
  CONSTRAINT activity_log_action_valid
    CHECK (action ~ '^[a-z][a-z0-9_.]*$' AND length(action) <= 100),
  CONSTRAINT activity_log_entity_type_valid
    CHECK (entity_type ~ '^[a-z][a-z0-9_]*$' AND length(entity_type) <= 100),
  CONSTRAINT activity_log_entity_id_valid CHECK (length(entity_id) BETWEEN 1 AND 200),
  CONSTRAINT activity_log_details_is_object CHECK (jsonb_typeof(details) = 'object')
);

CREATE INDEX activity_log_user ON activity_log (user_id, occurred_at DESC, seq DESC);

-- Append-only: what was written stays. The retention task (453) needs its own migration.
CREATE FUNCTION audit_log_refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% can only be added to', TG_TABLE_NAME;
END
$$;

CREATE TRIGGER audit_log_keep_rows BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_refuse_change();
CREATE TRIGGER audit_log_keep_table BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_refuse_change();
CREATE TRIGGER activity_log_keep_rows BEFORE UPDATE OR DELETE ON activity_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_refuse_change();
CREATE TRIGGER activity_log_keep_table BEFORE TRUNCATE ON activity_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_refuse_change();

-- What was announced before the log existed (docs/decisions/017). Finished events are not sent
-- again, so they are copied once, here. The same mapping as domain/event-mapping.ts of Module 21;
-- a test compares the two. These payloads hold ids, roles and statuses only.
INSERT INTO audit_log
  (occurred_at, actor_id, action, entity_type, entity_id, before, after, correlation_id, source_id)
SELECT
  occurred_at,
  CASE
    WHEN type LIKE 'user.%' THEN (payload->>'userId')::uuid
    WHEN type = 'role.changed' THEN (payload->>'changedBy')::uuid
    WHEN type = 'request.created' THEN (payload->>'customerId')::uuid
    WHEN type = 'request.status_changed' THEN (payload->>'changedBy')::uuid
  END,
  type,
  CASE
    WHEN type = 'session.revoked' THEN 'session'
    WHEN type LIKE 'request.%' THEN 'request'
    ELSE 'user'
  END,
  CASE
    WHEN type = 'session.revoked' THEN payload->>'sessionId'
    WHEN type LIKE 'request.%' THEN payload->>'requestId'
    ELSE payload->>'userId'
  END,
  CASE type
    WHEN 'role.changed' THEN jsonb_build_object('roles', payload->'before')
    WHEN 'request.status_changed' THEN jsonb_build_object('status', payload->'from')
  END,
  CASE type
    WHEN 'user.registered' THEN jsonb_build_object('accountType', payload->'accountType')
    WHEN 'role.changed' THEN jsonb_build_object('roles', payload->'after')
    WHEN 'session.revoked' THEN jsonb_build_object('userId', payload->'userId')
    WHEN 'request.created' THEN jsonb_build_object('customerId', payload->'customerId',
      'serviceType', payload->'serviceType', 'amount', payload->'amount')
    WHEN 'request.status_changed' THEN jsonb_build_object('status', payload->'to')
  END,
  correlation_id,
  id
FROM outbox_events
WHERE type IN ('user.registered', 'user.email_verified', 'user.phone_verified',
               'user.password_changed', 'role.changed', 'session.revoked',
               'request.created', 'request.status_changed')
ORDER BY seq;

INSERT INTO activity_log
  (occurred_at, user_id, action, entity_type, entity_id, details, source_id)
SELECT
  occurred_at,
  (CASE WHEN type LIKE 'request.%' THEN payload->>'customerId' ELSE payload->>'userId' END)::uuid,
  type,
  CASE WHEN type LIKE 'request.%' THEN 'request' ELSE 'user' END,
  CASE WHEN type LIKE 'request.%' THEN payload->>'requestId' ELSE payload->>'userId' END,
  CASE type
    WHEN 'request.created' THEN jsonb_build_object('serviceType', payload->'serviceType')
    WHEN 'request.status_changed' THEN jsonb_build_object('serviceType', payload->'serviceType',
      'from', payload->'from', 'to', payload->'to')
  END,
  id
FROM outbox_events
WHERE type IN ('user.registered', 'user.email_verified', 'user.phone_verified',
               'user.password_changed', 'request.created', 'request.status_changed')
ORDER BY seq;
