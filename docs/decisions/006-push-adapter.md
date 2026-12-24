# 006: Push notification adapter (task 157)

`createPushSender` (Module 16) implements the `PushSender` port: FCM HTTP v1 and APNs.

- Tokens come from the caller. A long hexadecimal token goes to APNs, anything else to FCM.
  An iPhone app that registers with Firebase gives an FCM token, which goes through FCM.
- Delete a token only when the reason is `invalid token` (`isInvalidPushToken`).
- The APNs `environment` must match the app build. With the wrong one, Apple calls good tokens bad.
- The adapter does not retry a failed or timed-out send (task 162). It tries again only when a
  provider refuses an old sign-in, or a token belongs to the other app.
- It does not remember earlier calls. The caller (task 160) must not send one event twice.
- Nothing reads the credentials from the environment yet. The task that starts sending must add
  them to `platform/config.ts` and `.env.example`.
- The fake for tests is `InMemoryPushSender` in `@dm/contracts`.
