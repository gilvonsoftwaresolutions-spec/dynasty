-- Task 7, Module 01: an account can be switched off by its owner, and marked as deleted.
ALTER TABLE users DROP CONSTRAINT users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
  CHECK (status IN ('active', 'suspended', 'deactivated', 'deleted'));
-- When the account was marked as deleted. Task 15 counts its retention time from here.
ALTER TABLE users ADD COLUMN deleted_at timestamptz;
UPDATE users SET deleted_at = updated_at WHERE status = 'deleted';

ALTER TABLE login_events DROP CONSTRAINT login_events_outcome_check;
ALTER TABLE login_events ADD CONSTRAINT login_events_outcome_check
  CHECK (outcome IN ('success', 'unknown_user', 'wrong_password', 'account_suspended',
                     'account_deactivated', 'account_deleted'));
