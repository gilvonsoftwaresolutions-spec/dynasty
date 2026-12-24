// Public interface of Module 16: Notifications.
// Other modules may import only what is exported here.
export const MODULE_ID = '16';

export { NOTIFICATION_CATALOGUE } from './domain/catalogue.js';
export { AUDIENCES, CHANNELS } from './domain/types.js';
export type {
  Audience,
  Channel,
  Delivery,
  NoneRule,
  NotificationRule,
  NotifyRule,
} from './domain/types.js';
export { channelsFor, getNotificationRule, notifyingEvents } from './application/lookup.js';

// Task 156: message templates.
export { variablesFor, type Variable } from './domain/variables.js';
export {
  parseTemplate,
  renderTemplate,
  type TemplateContent,
  type TemplateInput,
  type TemplateKey,
} from './domain/template.js';
export { SEED_TEMPLATES } from './domain/seed.js';
export type { StoredTemplate, TemplateFilter, TemplateStore } from './application/templates.js';
export {
  NotificationsModule,
  type NotificationsOptions,
} from './presentation/notifications.module.js';
export type { Caller, CallerResolver } from './presentation/admin.guard.js';

// Task 157: push notifications. The interface is `PushSender` in @dm/contracts.
export { isInvalidPushToken, PUSH_FAILURE, type PushFailure } from './domain/push.js';
export {
  createPushSender,
  type ClosablePushSender,
  type PushSettings,
} from './infrastructure/push/push-sender.js';
export type { FcmSettings } from './infrastructure/push/fcm.js';
export type { ApnsSettings } from './infrastructure/push/apns.js';

// Task 158: SMS. The interface is `SmsSender` in @dm/contracts.
export { SMS_FAILURE, SmsSendError, type SmsFailure } from './domain/sms.js';
export { createSmsSender, type SmsSettings } from './infrastructure/sms/sms-sender.js';
export { FakeSmsSender } from './infrastructure/sms/fake-sms-sender.js';

// Task 159: email. The interface is `EmailSender` in @dm/contracts.
export { EMAIL_FAILURE, EmailSendError, type EmailFailure } from './domain/email.js';
export { createEmailSender, type EmailSettings } from './infrastructure/email/smtp-sender.js';
export { FakeEmailSender } from './infrastructure/email/fake-email-sender.js';
