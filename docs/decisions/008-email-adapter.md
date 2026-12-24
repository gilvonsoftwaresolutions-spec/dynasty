# 008: Email adapter (task 159)

`createEmailSender` (Module 16) implements the `EmailSender` port over SMTP, using `nodemailer`.

**Transport: SMTP. PROPOSED, the team must confirm.** The build guide names no email provider.
SMTP works with the usual email services, so choosing one only changes settings.

- The connection is always encrypted: TLS on port 465, otherwise STARTTLS is required.
- Success means the mail server accepted the email, not that it reached the inbox (task 162). The
  message id is the email's `Message-ID` header, made by the adapter.
- Bad input rejects with `DomainError` (`VALIDATION_FAILED`). Every other failure rejects with
  `EmailSendError`, which holds a `reason` and no address, content or password.
- No retry. After `timed out` or `provider unavailable` the email may have been sent, so a retry
  can send it twice (task 162 decides).
- It does not remember earlier calls. The caller must not send one event twice.
- Nothing reads the settings from the environment yet. The task that starts sending must add host,
  port, user, password and from address to `platform/config.ts` and `.env.example`.
- The fake for tests is `FakeEmailSender` (Module 16). Modules that may not import Module 16 use
  `InMemoryEmailSender` from `@dm/contracts`.
