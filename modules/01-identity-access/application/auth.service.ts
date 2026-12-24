import { DomainError } from '@dm/contracts';
import type { Transaction } from '@dm/platform';
import type {
  Account,
  AccountStore,
  Identifier,
  LoginOutcome,
  NewAccount,
  PasswordHasher,
  StoredAccount,
} from './accounts.js';
import type { SessionService, SessionTokens } from './sessions.js';

export type Registration = Omit<NewAccount, 'passwordHash'> & { password: string };

export interface Credentials {
  identifier: Identifier;
  password: string;
  ipAddress: string | null;
  userAgent: string | null;
}

/** One text for every refused login, so it does not reveal which accounts exist. */
export const LOGIN_REFUSED = 'Wrong email, phone or password';

function outcomeOf(account: StoredAccount | undefined, passwordOk: boolean): LoginOutcome {
  if (!account) return 'unknown_user';
  if (!passwordOk) return 'wrong_password';
  return account.status === 'active' ? 'success' : `account_${account.status}`;
}

export class AuthService {
  constructor(
    private readonly accounts: AccountStore,
    private readonly passwords: PasswordHasher,
    /** Left out, a login only checks the password and gives no tokens. */
    private readonly sessions?: Pick<SessionService, 'start'>,
  ) {}

  async register({ password, ...account }: Registration, tx?: Transaction): Promise<Account> {
    const passwordHash = await this.passwords.hash(password);
    return this.accounts.create({ ...account, passwordHash }, tx);
  }

  /** Checks the password and starts a session. */
  async login({
    identifier,
    password,
    ipAddress,
    userAgent,
  }: Credentials): Promise<{ user: Account; tokens: SessionTokens | undefined }> {
    const found = await this.accounts.find(identifier);
    // Always verified, so an unknown account takes as long to refuse as a wrong password.
    const passwordOk = await this.passwords.verify(password, found?.passwordHash);
    let outcome = outcomeOf(found, passwordOk);
    let tokens: SessionTokens | undefined;
    if (outcome === 'success' && this.sessions) {
      tokens = await this.sessions.start(found!.id, found!.passwordHash);
      // The password was changed, or the account blocked, while this login was being checked.
      if (!tokens) outcome = 'wrong_password';
    }
    await this.accounts.recordLogin({
      userId: found?.id ?? null,
      outcome,
      ipAddress,
      userAgent,
    });
    if (outcome !== 'success') throw new DomainError('NOT_SIGNED_IN', LOGIN_REFUSED);
    const { id, accountType, email, phone } = found!;
    return { user: { id, accountType, email, phone }, tokens };
  }
}
