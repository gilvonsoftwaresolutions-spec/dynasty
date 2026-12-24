import { DomainError } from '@dm/contracts';
import { Logger } from '@nestjs/common';
import { newCode } from '../domain/verification.js';
import type { PasswordHasher } from './accounts.js';

export interface CodeStore {
  /**
   * Replaces any open code with this one. Saves nothing and answers false if no account may
   * use such a code with this email or phone, or if it asked too recently or too often.
   */
  issue(to: string, codeHash: string): Promise<boolean>;
  /** Counts one try against the open code. Undefined if there is no code that can still be used. */
  takeAttempt(to: string): Promise<{ id: string; codeHash: string } | undefined>;
}

export interface VerificationStore extends CodeStore {
  /**
   * Uses up the code, marks the email or phone confirmed and saves its event, all together.
   * False if the code was used or replaced in the meantime.
   */
  confirm(tokenId: string): Promise<boolean>;
}

/** One text for wrong, expired, used and unknown, so that nothing is revealed. */
export const CODE_REFUSED = 'The code is wrong or has expired';

/** Nest names for the two services. */
export const EMAIL_VERIFICATION = Symbol('EMAIL_VERIFICATION');
export const PHONE_VERIFICATION = Symbol('PHONE_VERIFICATION');

/** Sends the code to an email address or a phone number. */
export type DeliverCode = (to: string, code: string) => Promise<unknown>;

/** Sending and checking a one-time code, whatever it is for. */
export class OneTimeCodes {
  private readonly logger = new Logger('Verification');

  constructor(
    private readonly codes: CodeStore,
    /** The same slow, salted hash as for passwords: a short code needs it just as much. */
    protected readonly hasher: PasswordHasher,
    private readonly deliver: DeliverCode,
  ) {}

  /** Never says whether a code was sent, so it does not reveal which accounts exist. */
  async request(to: string): Promise<void> {
    const code = newCode();
    // Hashed for every address, so that unknown ones do not answer noticeably faster.
    if (!(await this.codes.issue(to, await this.hasher.hash(code)))) return;
    // Not awaited: waiting for the provider would show that the account exists.
    void this.deliver(to, code).catch((error: { reason?: string; name?: string }) => {
      // Only why it failed. Never the address, the number or the code.
      this.logger.error(`Verification code not sent: ${error.reason ?? error.name}`);
    });
  }

  /** Does `use` only for the right code. `use` answers false if the code is no longer open. */
  protected async redeem(
    to: string,
    code: string,
    use: (tokenId: string) => Promise<boolean>,
  ): Promise<void> {
    const token = await this.codes.takeAttempt(to);
    const matches = await this.hasher.verify(code, token?.codeHash);
    if (!token || !matches || !(await use(token.id))) {
      throw new DomainError('VALIDATION_FAILED', CODE_REFUSED, {
        fields: { code: 'is wrong or has expired' },
      });
    }
  }
}

/** The one-time code that confirms an email or a phone. */
export class CodeVerificationService extends OneTimeCodes {
  constructor(
    private readonly store: VerificationStore,
    hasher: PasswordHasher,
    deliver: DeliverCode,
  ) {
    super(store, hasher, deliver);
  }

  verify(to: string, code: string): Promise<void> {
    return this.redeem(to, code, (tokenId) => this.store.confirm(tokenId));
  }
}
