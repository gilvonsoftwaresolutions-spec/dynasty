# 007: SMS adapter (task 158)

`createSmsSender` (Module 16) implements the `SmsSender` port.

**Provider: Africa's Talking. PROPOSED, the team must confirm.** The build guide names no SMS
provider. Changing it means replacing `infrastructure/sms/sms-sender.ts`; callers use the port.

- Success means the provider accepted the message, not that the phone received it (task 162).
- Bad input rejects with `DomainError` (`VALIDATION_FAILED`). Every other failure rejects with
  `SmsSendError`, which holds a `reason` and no number, text or key.
- No retry. After `timed out`, `provider unavailable` or `unreadable provider answer` the message
  may have been sent, so a retry can send it twice (task 162 decides).
- It does not remember earlier calls. The caller must not send one event twice.
- Nothing reads the settings from the environment yet. The task that starts sending must add the
  username, API key and sender id to `platform/config.ts` and `.env.example`.
- The fake for tests is `FakeSmsSender` (Module 16). Modules that may not import Module 16 use
  `InMemorySmsSender` from `@dm/contracts`.
- The request format was checked against the official Node SDK (`africastalking` 0.7.9). The
  status codes come from a third-party summary and memory, because the official pages did not
  load. It has not been run against the provider's sandbox.
