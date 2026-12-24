-- Task 3, Module 01.
ALTER TABLE users ADD COLUMN phone_verified_at timestamptz;

ALTER TABLE verification_tokens DROP CONSTRAINT verification_tokens_purpose_check;
ALTER TABLE verification_tokens ADD CONSTRAINT verification_tokens_purpose_check
  CHECK (purpose IN ('email_verify', 'phone_verify'));
