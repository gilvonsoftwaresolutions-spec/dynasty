import type { EmailSender, SmsSender } from '@dm/contracts';
import { createPool } from '@dm/platform';
import { Logger, Module, type DynamicModule } from '@nestjs/common';
import { NOTHING_GRANTED, type AccessStore } from '../application/access.js';
import type { AccountStatusStore } from '../application/account-status.js';
import type { AccountSessionStore, DeviceStore } from '../application/devices.js';
import type { StaffStore } from '../application/staff.js';
import type { AccountStore } from '../application/accounts.js';
import { AuthService } from '../application/auth.service.js';
import {
  CodeVerificationService,
  EMAIL_VERIFICATION,
  OneTimeCodes,
  PHONE_VERIFICATION,
  type DeliverCode,
  type VerificationStore,
} from '../application/code-verification.js';
import { MfaService, type MfaStore } from '../application/mfa.service.js';
import { PASSWORDS, PasswordService, type PasswordStore } from '../application/password.service.js';
import { VERIFICATION_RULES } from '../domain/verification.js';
import { PgAccountSessionStore } from '../infrastructure/pg-account-session-store.js';
import { PgDeviceStore } from '../infrastructure/pg-device-store.js';
import { PgAccessStore } from '../infrastructure/pg-access-store.js';
import { PgAccountStatusStore } from '../infrastructure/pg-account-status-store.js';
import { PgAccountStore } from '../infrastructure/pg-account-store.js';
import { KeyedMfaVault } from '../infrastructure/mfa-vault.js';
import { PgMfaStore } from '../infrastructure/pg-mfa-store.js';
import { PgPasswordStore } from '../infrastructure/pg-password-store.js';
import { PgStaffStore } from '../infrastructure/pg-staff-store.js';
import { PgVerificationStore } from '../infrastructure/pg-verification-store.js';
import { ScryptPasswordHasher } from '../infrastructure/scrypt-password-hasher.js';
import { ACCOUNT_STATUS, AccountStatusController } from './account-status.controller.js';
import { AuthController } from './auth.controller.js';
import { SessionService } from '../application/sessions.js';
import { PasswordController } from './password.controller.js';
import { MeController } from './me.controller.js';
import { MfaController } from './mfa.controller.js';
import { ACCOUNT_SESSIONS, DEVICE_STORE, MySessionsController } from './my-sessions.controller.js';
import { ACCESS_STORE, PermissionGuard } from './permission.guard.js';
import {
  INVITATIONS,
  SendInvitation,
  STAFF_PASSWORDS,
  STAFF_STORE,
  StaffController,
  type Invitations,
} from './staff.controller.js';
import {
  CALLER_RESOLVER,
  NOBODY_SIGNED_IN,
  SignedInGuard,
  type CallerResolver,
} from './signed-in.guard.js';
import { SessionController } from './session.controller.js';
import type { SignIn } from './sign-in.js';
import {
  EmailVerificationController,
  PhoneVerificationController,
} from './verification.controllers.js';

export interface IdentityOptions {
  /** A PostgreSQL address, or a ready store (tests). */
  database: string | AccountStore;
  /** Send the verification codes. Left out: nothing is sent, and each failure is logged. */
  email?: EmailSender;
  sms?: SmsSender;
  /** Only needed when `database` is not an address (tests). */
  verification?: VerificationStore;
  phoneVerification?: VerificationStore;
  passwords?: PasswordStore;
  /** Roles and permissions. Only needed when `database` is not an address (tests). */
  access?: AccessStore;
  staff?: StaffStore;
  accountStatus?: AccountStatusStore;
  accountSessions?: AccountSessionStore;
  devices?: DeviceStore;
  mfa?: MfaStore;
  /**
   * Protects the second-factor secrets of staff. The application must give it on servers. Left
   * out, a key that is public is used: for development and tests only.
   */
  mfaKey?: string;
  /** Tokens and sessions. Left out (tests), login gives no tokens and there is no refresh. */
  signIn?: SignIn;
  /** Who is calling, instead of the one from `signIn` (tests). With neither, nobody is. */
  callers?: CallerResolver;
}

/** Public, so it protects nothing. Kept the same so that local set-ups survive a restart. */
const DEVELOPMENT_MFA_KEY = 'development-only-second-factor-key';

const notSetUp = (what: string) => () =>
  Promise.reject(Object.assign(new Error(), { name: `${what} is not set up` }));
const NO_EMAIL: EmailSender = { send: notSetUp('email') };
const NO_SMS: SmsSender = { send: notSetUp('SMS') };

const emailCode =
  (sender: EmailSender): DeliverCode =>
  (to, code) =>
    sender.send({
      to,
      subject: 'Confirm your Dynasty Metro email',
      text:
        `Your email confirmation code is ${code}\n\n` +
        `It works once and expires in ${VERIFICATION_RULES.lifetimeMinutes} minutes. ` +
        'If you did not ask for it, you can ignore this email.',
    });

const resetEmail =
  (sender: EmailSender): DeliverCode =>
  (to, code) =>
    sender.send({
      to,
      subject: 'Reset your Dynasty Metro password',
      text:
        `Your password reset code is ${code}\n\n` +
        `It works once and expires in ${VERIFICATION_RULES.lifetimeMinutes} minutes. ` +
        'If you did not ask for it, you can ignore this email. Your password is unchanged.',
    });

const inviteText = (code: string) =>
  `You are invited to the Dynasty Metro staff. Choose your password with the code ${code}. ` +
  `It expires in ${VERIFICATION_RULES.lifetimeMinutes} minutes; after that, use "Forgot password".`;

const inviteCode =
  (email: EmailSender, sms: SmsSender): DeliverCode =>
  (to, code) =>
    to.includes('@')
      ? email.send({ to, subject: 'Your Dynasty Metro staff account', text: inviteText(code) })
      : sms.send({ to, text: inviteText(code) });

const smsCode =
  (sender: SmsSender): DeliverCode =>
  (to, code) =>
    sender.send({
      to,
      text:
        `Your Dynasty Metro code is ${code}. ` +
        `It expires in ${VERIFICATION_RULES.lifetimeMinutes} minutes. Do not share it.`,
    });

@Module({})
export class IdentityModule {
  static register({
    database,
    email = NO_EMAIL,
    sms = NO_SMS,
    verification,
    phoneVerification,
    passwords,
    access,
    staff,
    accountStatus,
    accountSessions,
    devices,
    mfa,
    mfaKey = DEVELOPMENT_MFA_KEY,
    signIn,
    callers = signIn?.callers ?? NOBODY_SIGNED_IN,
  }: IdentityOptions): DynamicModule {
    const pool = typeof database === 'string' ? createPool(database) : undefined;
    const store = typeof database === 'string' ? new PgAccountStore(pool!) : database;
    const hasher = new ScryptPasswordHasher();
    const emailStore = verification ?? (pool && new PgVerificationStore(pool, 'email'));
    const phoneStore = phoneVerification ?? (pool && new PgVerificationStore(pool, 'phone'));
    const passwordStore = passwords ?? (pool && new PgPasswordStore(pool));
    const accessStore = access ?? (pool ? new PgAccessStore(pool) : NOTHING_GRANTED);
    const staffStore = staff ?? (pool && new PgStaffStore(pool));
    const statusStore = accountStatus ?? (pool && new PgAccountStatusStore(pool));
    const sessionStore = accountSessions ?? (pool && new PgAccountSessionStore(pool));
    const deviceStore = devices ?? (pool && new PgDeviceStore(pool));
    const mfaStore = mfa ?? (pool && new PgMfaStore(pool));
    const mfaLog = new Logger('TwoFactor');
    // The invitation is a password reset code, so the reset address accepts it.
    const invitations: Invitations = passwordStore
      ? new OneTimeCodes(passwordStore, hasher, inviteCode(email, sms))
      : { request: async () => {} };
    const sendResetCode: DeliverCode = (to, code) =>
      (to.includes('@') ? resetEmail(email) : smsCode(sms))(to, code);
    const codes = (provide: symbol, codeStore: VerificationStore, deliver: DeliverCode) => ({
      provide,
      useValue: new CodeVerificationService(codeStore, hasher, deliver),
    });
    return {
      module: IdentityModule,
      controllers: [
        AuthController,
        ...(emailStore ? [EmailVerificationController] : []),
        ...(phoneStore ? [PhoneVerificationController] : []),
        ...(passwordStore ? [PasswordController] : []),
        ...(signIn ? [SessionController] : []),
        ...(mfaStore ? [MfaController] : []),
        ...(access || pool ? [MeController] : []),
        ...(staffStore ? [StaffController] : []),
        ...(statusStore ? [AccountStatusController] : []),
        ...(sessionStore && deviceStore ? [MySessionsController] : []),
      ],
      providers: [
        { provide: AuthService, useValue: new AuthService(store, hasher, signIn?.sessions) },
        ...(signIn ? [{ provide: SessionService, useValue: signIn.sessions }] : []),
        { provide: CALLER_RESOLVER, useValue: callers },
        { provide: ACCESS_STORE, useValue: accessStore },
        PermissionGuard,
        ...(mfaStore
          ? [
              {
                provide: MfaService,
                useValue: new MfaService(
                  mfaStore,
                  new KeyedMfaVault(mfaKey),
                  undefined,
                  (message) => mfaLog.warn(message),
                ),
              },
            ]
          : []),
        ...(sessionStore && deviceStore
          ? [
              { provide: ACCOUNT_SESSIONS, useValue: sessionStore },
              { provide: DEVICE_STORE, useValue: deviceStore },
            ]
          : []),
        SignedInGuard,
        ...(statusStore ? [{ provide: ACCOUNT_STATUS, useValue: statusStore }] : []),
        ...(staffStore
          ? [
              { provide: STAFF_STORE, useValue: staffStore },
              { provide: STAFF_PASSWORDS, useValue: hasher },
              { provide: INVITATIONS, useValue: invitations },
              SendInvitation,
            ]
          : []),
        ...(emailStore ? [codes(EMAIL_VERIFICATION, emailStore, emailCode(email))] : []),
        ...(phoneStore ? [codes(PHONE_VERIFICATION, phoneStore, smsCode(sms))] : []),
        ...(passwordStore
          ? [
              {
                provide: PASSWORDS,
                useValue: new PasswordService(passwordStore, hasher, sendResetCode),
              },
            ]
          : []),
        // Closes this application's connections when it stops.
        {
          provide: 'M01_POOL_CLOSER',
          useValue: {
            onModuleDestroy: async () => {
              await signIn?.close();
              await pool?.end();
            },
          },
        },
      ],
    };
  }
}
