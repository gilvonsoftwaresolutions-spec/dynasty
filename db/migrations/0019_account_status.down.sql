-- A switched-off account stays blocked: it becomes suspended.
UPDATE users SET status = 'suspended' WHERE status = 'deactivated';
ALTER TABLE users DROP CONSTRAINT users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
  CHECK (status IN ('active', 'suspended', 'deleted'));
ALTER TABLE users DROP COLUMN deleted_at;

UPDATE login_events SET outcome = 'account_suspended' WHERE outcome = 'account_deactivated';
ALTER TABLE login_events DROP CONSTRAINT login_events_outcome_check;
ALTER TABLE login_events ADD CONSTRAINT login_events_outcome_check
  CHECK (outcome IN ('success', 'unknown_user', 'wrong_password', 'account_suspended',
                     'account_deleted'));
