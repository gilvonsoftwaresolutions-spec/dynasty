import { STAFF_ROLES } from '@dm/contracts';
import { z } from 'zod';
import {
  normalizeEmail,
  normalizePhone,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  REGISTRABLE_ACCOUNT_TYPES,
} from '../domain/identifiers.js';
import { REASON_MAX_LENGTH } from '../domain/account-status.js';
import { MFA_CODE, normalizeMfaCode } from '../domain/mfa.js';
import { VERIFICATION_RULES } from '../domain/verification.js';

const email = z
  .string()
  .transform(normalizeEmail)
  .pipe(z.email('is not a valid email address').max(254, 'is too long'));

const phone = z
  .string()
  .max(30, 'is too long')
  .transform((value, ctx) => {
    const normalized = normalizePhone(value);
    if (normalized) return normalized;
    ctx.addIssue({ code: 'custom', message: 'is not a valid phone number' });
    return z.NEVER;
  });

const password = z
  .string()
  .max(PASSWORD_MAX_LENGTH, `has at most ${PASSWORD_MAX_LENGTH} characters`);

const newPassword = password.min(
  PASSWORD_MIN_LENGTH,
  `needs at least ${PASSWORD_MIN_LENGTH} characters`,
);

export const registerSchema = z
  .strictObject({
    accountType: z.enum(REGISTRABLE_ACCOUNT_TYPES),
    email: email.optional(),
    phone: phone.optional(),
    password: newPassword,
  })
  .refine((body) => body.email !== undefined || body.phone !== undefined, {
    path: ['email'],
    message: 'give an email or a phone number',
  });

const oneOfEmailOrPhone = (body: { email?: string | undefined; phone?: string | undefined }) =>
  (body.email === undefined) !== (body.phone === undefined);
const ONE_OF = { path: ['email'], message: 'give either an email or a phone number' };

export const loginSchema = z
  .strictObject({
    email: email.optional(),
    phone: phone.optional(),
    password: password.min(1, 'is required'),
  })
  .refine(oneOfEmailOrPhone, ONE_OF);

const code = z
  .string()
  .trim()
  .regex(
    new RegExp(`^[0-9]{${VERIFICATION_RULES.codeLength}}$`),
    `must be ${VERIFICATION_RULES.codeLength} digits`,
  );

export const verifyEmailRequestSchema = z.strictObject({ email });
export const verifyEmailSchema = z.strictObject({ email, code });

export const phoneOtpSchema = z.strictObject({ phone });
export const verifyPhoneSchema = z.strictObject({ phone, code });

export const forgotPasswordSchema = z
  .strictObject({ email: email.optional(), phone: phone.optional() })
  .refine(oneOfEmailOrPhone, ONE_OF);

export const resetPasswordSchema = z
  .strictObject({
    email: email.optional(),
    phone: phone.optional(),
    code,
    password: newPassword,
  })
  .refine(oneOfEmailOrPhone, ONE_OF);

export const changePasswordSchema = z
  .strictObject({ currentPassword: password.min(1, 'is required'), newPassword })
  // Compared as the hasher reads them. This also means a repeated request changes nothing.
  .refine((body) => body.currentPassword.normalize('NFKC') !== body.newPassword.normalize('NFKC'), {
    path: ['newPassword'],
    message: 'must differ from the current password',
  });

/** Ours are 43 characters. Anything else is simply not found. */
const refreshToken = z.string().min(1, 'is required').max(200, 'is too long');

export const refreshSchema = z.strictObject({ refreshToken });
/** The body may be left out. */
const maybeSent = refreshToken.optional();
export const logoutSchema = z.strictObject({ refreshToken: maybeSent }).optional();

const staffRole = z.enum(STAFF_ROLES, `must be one of ${STAFF_ROLES.join(', ')}`);
const staffRoles = z
  .array(staffRole)
  .refine((roles) => new Set(roles).size === roles.length, 'names a role twice');

export const inviteStaffSchema = z
  .strictObject({
    email: email.optional(),
    phone: phone.optional(),
    roles: staffRoles.min(1, 'give at least one role'),
  })
  .refine((body) => body.email !== undefined || body.phone !== undefined, {
    path: ['email'],
    message: 'give an email or a phone number',
  });

/** An empty list takes every role away. */
export const staffRolesSchema = z.strictObject({
  userId: z.uuid('is not a valid user').toLowerCase(),
  roles: staffRoles,
});

/** Only the page numbers, which are checked apart. Anything else is refused, not ignored. */
export const staffListSchema = z.strictObject({
  page: z.unknown().optional(),
  pageSize: z.unknown().optional(),
});

export const firstAdminSchema = z
  .strictObject({ email: email.optional(), phone: phone.optional(), password: newPassword })
  .refine((body) => body.email !== undefined || body.phone !== undefined, {
    path: ['email'],
    message: 'give an email or a phone number',
  });

/** FCM and APNs tokens are plain ASCII without spaces, and at most 4096 long. */
export const deviceSchema = z.strictObject({
  token: z
    .string('is required')
    .max(4096, 'is too long')
    .regex(/^[\x21-\x7e]+$/, 'is not a device token'),
});

export const endSessionsSchema = z
  .strictObject({
    sessionId: z.uuid('is not a valid session').toLowerCase().optional(),
    others: z.literal('true', 'must be true').optional(),
  })
  .refine((query) => (query.sessionId === undefined) !== (query.others === undefined), {
    path: ['sessionId'],
    message: 'give either sessionId or others=true',
  });

/** Only the page numbers, which are checked apart. */
export const sessionListSchema = z.strictObject({
  page: z.unknown().optional(),
  pageSize: z.unknown().optional(),
});

/** Enrolment takes nothing: no body, or an empty one. */
export const mfaEnrolSchema = z.strictObject({}).optional();

export const mfaVerifySchema = z.strictObject({
  code: z
    .string('is required')
    .max(32, 'is too long')
    .transform(normalizeMfaCode)
    .pipe(z.string().regex(MFA_CODE, 'is not a 6-digit code or a recovery code')),
});

export const userIdSchema = z.object({ id: z.uuid('is not a valid user').toLowerCase() });

/** Why an account is suspended or reactivated. */
export const statusReasonSchema = z.strictObject({
  reason: z
    .string('is required')
    .trim()
    .min(1, 'is required')
    .max(REASON_MAX_LENGTH, `has at most ${REASON_MAX_LENGTH} characters`),
});

/** Deactivation takes nothing: no body, or an empty one. */
export const deactivateSchema = z.strictObject({}).optional();
