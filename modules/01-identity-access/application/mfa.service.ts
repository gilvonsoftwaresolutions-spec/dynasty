import { randomBytes } from 'node:crypto';
import { DomainError } from '@dm/contracts';
import {
  base32,
  matchingStep,
  MFA_RULES,
  normalizeMfaCode,
  otpauthUrl,
  recoveryCodesOf,
} from '../domain/mfa.js';
import type { SessionRef } from './sessions.js';

/** A row of `user_mfa`. */
export interface MfaRecord {
  secretEncrypted: string;
  recoveryCodeHashes: readonly string[];
  confirmedAt: Date | null;
  pendingSessionId: string | null;
  lastUsedStep: number | null;
  verifiedSessions: readonly string[];
  failedAttempts: number;
  lockedUntil: Date | null;
}

export interface MfaState {
  /** Email or phone, shown by the authenticator app. */
  accountName: string;
  /** The sessions of this user that can still be used. */
  liveSessions: readonly string[];
  record: MfaRecord | undefined;
}

export interface MfaStore {
  /**
   * Reads the state of one user, then saves the record that `decide` returns, if any. Calls for
   * the same user run one after another, so each sees what the one before saved.
   */
  update<T>(
    userId: string,
    decide: (state: MfaState) => { save?: MfaRecord; result: T },
  ): Promise<T>;
}

/** Protects what is saved with a key that the database does not hold. */
export interface MfaVault {
  seal(secret: Buffer, userId: string): string;
  open(sealed: string, userId: string): Buffer;
  /** The same code of the same user always gives the same text. */
  hashCode(code: string, userId: string): string;
}

export interface Enrolment {
  /** To type into the authenticator app. */
  secret: string;
  /** To show as a QR code. */
  otpauthUrl: string;
  /** Each works once, instead of a code from the app. */
  recoveryCodes: string[];
}

export interface Verified {
  verified: true;
  recoveryCodesLeft: number;
}

type Refusal = 'not_set_up' | 'locked' | 'wrong' | 'now_locked';
type Outcome = { left: number; usedRecovery: boolean } | { refused: Refusal };

const LOCKED = 'Too many wrong codes. Try again later';

export class MfaService {
  constructor(
    private readonly store: MfaStore,
    private readonly vault: MfaVault,
    private readonly now: () => Date = () => new Date(),
    /** Ids only: told about what someone may want to look into. */
    private readonly warn: (message: string) => void = () => {},
  ) {}

  /**
   * Gives a secret to add to an authenticator app. It counts only after `verify`. Asking again in
   * the same session gives the same answer. Another session gets a new secret, so that nobody can
   * learn a secret that someone else then confirms.
   */
  async enrol({ userId, sessionId }: SessionRef): Promise<Enrolment> {
    const made = await this.store.update(userId, ({ accountName, record }) => {
      if (record?.confirmedAt) return { result: undefined };
      if (record?.pendingSessionId === sessionId) {
        const secret = this.vault.open(record.secretEncrypted, userId);
        return { result: { accountName, secret } };
      }
      const secret = randomBytes(MFA_RULES.secretBytes);
      return {
        save: {
          secretEncrypted: this.vault.seal(secret, userId),
          recoveryCodeHashes: recoveryCodesOf(secret).map((code) =>
            this.vault.hashCode(normalizeMfaCode(code), userId),
          ),
          confirmedAt: null,
          pendingSessionId: sessionId,
          lastUsedStep: null,
          verifiedSessions: [],
          failedAttempts: record?.failedAttempts ?? 0,
          lockedUntil: record?.lockedUntil ?? null,
        },
        result: { accountName, secret },
      };
    });
    if (!made) {
      throw new DomainError('CONFLICT', 'Two-factor sign-in is already set up');
    }
    const secret = base32(made.secret);
    return {
      secret,
      otpauthUrl: otpauthUrl(made.accountName, secret),
      recoveryCodes: recoveryCodesOf(made.secret),
    };
  }

  /**
   * Gives the second factor for this session, with a code from the app or a recovery code. The
   * first correct app code also completes the enrolment. A session that has already passed is told
   * so again, and no code is used up.
   *
   * `code` is already normalized (see `normalizeMfaCode`).
   */
  async verify({ userId, sessionId }: SessionRef, code: string): Promise<Verified> {
    const now = this.now();
    const outcome = await this.store.update<Outcome>(userId, ({ record, liveSessions }) => {
      if (!record) return { result: { refused: 'not_set_up' } };
      const left = record.recoveryCodeHashes.length;
      if (record.verifiedSessions.includes(sessionId)) {
        return { result: { left, usedRecovery: false } };
      }
      // Only the session that was given the secret can complete the enrolment.
      if (!record.confirmedAt && record.pendingSessionId !== sessionId) {
        return { result: { refused: 'not_set_up' } };
      }
      if (record.lockedUntil && record.lockedUntil > now) return { result: { refused: 'locked' } };

      let step: number | undefined;
      let hashes = record.recoveryCodeHashes;
      if (/^[0-9]+$/.test(code)) {
        const secret = this.vault.open(record.secretEncrypted, userId);
        step = matchingStep(secret, code, now, record.lastUsedStep);
      } else if (record.confirmedAt) {
        const hash = this.vault.hashCode(code, userId);
        hashes = hashes.filter((saved) => saved !== hash);
      }
      const usedRecovery = hashes.length < left;

      if (step === undefined && !usedRecovery) {
        const failed = record.failedAttempts + 1;
        const lock = failed >= MFA_RULES.maxAttempts;
        return {
          save: {
            ...record,
            failedAttempts: lock ? 0 : failed,
            lockedUntil: lock ? new Date(now.getTime() + MFA_RULES.lockMinutes * 60_000) : null,
          },
          result: { refused: lock ? 'now_locked' : 'wrong' },
        };
      }
      return {
        save: {
          ...record,
          recoveryCodeHashes: hashes,
          confirmedAt: record.confirmedAt ?? now,
          pendingSessionId: null,
          lastUsedStep: step ?? record.lastUsedStep,
          // Sessions that have ended are dropped, so the list does not grow without end.
          verifiedSessions: [
            ...record.verifiedSessions.filter((id) => liveSessions.includes(id)),
            sessionId,
          ],
          failedAttempts: 0,
          lockedUntil: null,
        },
        result: { left: hashes.length, usedRecovery },
      };
    });

    if ('refused' in outcome) {
      if (outcome.refused === 'not_set_up') {
        throw new DomainError('INVALID_STATE', 'Set up two-factor sign-in first');
      }
      if (outcome.refused === 'now_locked') {
        this.warn(`Too many wrong second-factor codes for user ${userId}`);
      }
      if (outcome.refused !== 'wrong') throw new DomainError('INVALID_STATE', LOCKED);
      throw new DomainError('VALIDATION_FAILED', 'The code is wrong', {
        fields: { code: 'is wrong or already used' },
      });
    }
    if (outcome.usedRecovery) this.warn(`A recovery code was used by user ${userId}`);
    return { verified: true, recoveryCodesLeft: outcome.left };
  }
}
