import { randomBytes } from 'node:crypto';
import { DomainError } from '@dm/contracts';
import { createPool } from '@dm/platform';
import { Logger } from '@nestjs/common';
import { SessionService, type SessionStore } from '../application/sessions.js';
import { needsSecondFactor, openBeforeSecondFactor } from '../domain/mfa.js';
import { JwtAccessTokens } from '../infrastructure/jwt-access-tokens.js';
import { PgSessionStore } from '../infrastructure/pg-session-store.js';
import type { Caller, CallerResolver } from './signed-in.guard.js';

export interface SignInOptions {
  /** A PostgreSQL address, or a ready store (tests). */
  database: string | SessionStore;
  /** Signs access tokens. Left out in development: they then stop working at a restart. */
  secret?: string;
}

/** Everything about staying signed in. One per application, shared by all modules. */
export interface SignIn {
  sessions: SessionService;
  /**
   * Who is calling, from `Authorization: Bearer <access token>`. Refuses (FORBIDDEN) a staff
   * session without its second factor, everywhere but where it can be given or signed out.
   */
  callers: CallerResolver;
  close(): Promise<void>;
}

const BEARER = /^Bearer ([A-Za-z0-9_.-]{1,1000})$/i;

export function createSignIn({
  database,
  secret = randomBytes(32).toString('hex'),
}: SignInOptions): SignIn {
  const pool = typeof database === 'string' ? createPool(database) : undefined;
  const store = typeof database === 'string' ? new PgSessionStore(pool!) : database;
  const logger = new Logger('Sessions');
  const sessions = new SessionService(store, new JwtAccessTokens(secret), ({ userId }) =>
    logger.warn(`A used refresh token was sent again. Session ended for user ${userId}`),
  );
  const identify = async (request: object): Promise<Caller | null> => {
    const { headers, method, route } = request as {
      headers?: { authorization?: string };
      method?: string;
      route?: { path?: string };
    };
    const token = BEARER.exec(headers?.authorization ?? '')?.[1];
    const found = token ? await sessions.authenticate(token) : undefined;
    if (!found) return null;
    const { secondFactor, ...caller } = found;
    // Checked here, where every module asks who is calling, so that no address can be missed.
    if (
      needsSecondFactor(caller.roles) &&
      secondFactor !== 'given' &&
      !openBeforeSecondFactor(method ?? '', route?.path ?? '')
    ) {
      throw new DomainError('FORBIDDEN', 'Two-factor sign-in is needed', {
        secondFactor: secondFactor === 'not_set_up' ? 'enrol' : 'verify',
      });
    }
    return caller;
  };
  // The permission check and a module's own guard ask about the same request: look it up once.
  // The next request is a new object, so it sees every change.
  const known = new WeakMap<object, Promise<Caller | null>>();
  return {
    sessions,
    callers: {
      resolve: (request) => {
        const key = request as object;
        const caller = known.get(key) ?? identify(key);
        known.set(key, caller);
        return caller;
      },
    },
    close: async () => pool?.end(),
  };
}
