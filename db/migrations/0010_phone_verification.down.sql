DELETE FROM verification_tokens WHERE purpose = 'phone_verify';
ALTER TABLE verification_tokens DROP CONSTRAINT verification_tokens_purpose_check;
ALTER TABLE verification_tokens ADD CONSTRAINT verification_tokens_purpose_check
  CHECK (purpose IN ('email_verify'));
ALTER TABLE users DROP COLUMN phone_verified_at;
