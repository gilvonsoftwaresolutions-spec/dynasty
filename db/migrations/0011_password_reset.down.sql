DROP TABLE refresh_tokens;
DELETE FROM verification_tokens WHERE purpose = 'password_reset';
ALTER TABLE verification_tokens DROP CONSTRAINT verification_tokens_purpose_check;
ALTER TABLE verification_tokens ADD CONSTRAINT verification_tokens_purpose_check
  CHECK (purpose IN ('email_verify', 'phone_verify'));
