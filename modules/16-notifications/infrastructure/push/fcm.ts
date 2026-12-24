import { PUSH_FAILURE, type PushContent, type PushFailure } from '../../domain/push.js';
import { readPrivateKey, signJwt } from './jwt.js';

/** From the Firebase service account file. */
export interface FcmSettings {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  /** Only tests change these. */
  signInUrl?: string;
  apiUrl?: string;
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

interface FcmError {
  error?: {
    message?: string;
    details?: { errorCode?: string; fieldViolations?: { field?: string }[] }[];
  };
}

class SignInFailed extends Error {
  constructor(readonly reason: PushFailure) {
    super(reason);
  }
}

function reasonFor(status: number, body: FcmError): PushFailure {
  const details = body.error?.details ?? [];
  const code = details.find((d) => d.errorCode)?.errorCode;
  if (code === 'UNREGISTERED') return PUSH_FAILURE.INVALID_TOKEN;
  // INVALID_ARGUMENT also covers bad messages, so it counts only when it names the token.
  const aboutToken =
    /registration token/i.test(body.error?.message ?? '') ||
    details.some((d) => d.fieldViolations?.some((v) => v.field === 'message.token'));
  if (status === 400 && aboutToken) return PUSH_FAILURE.INVALID_TOKEN;
  if (status === 401 || code === 'THIRD_PARTY_AUTH_ERROR') return PUSH_FAILURE.AUTHENTICATION;
  if (status === 429) return PUSH_FAILURE.RATE_LIMITED;
  if (status >= 500) return PUSH_FAILURE.UNAVAILABLE;
  return PUSH_FAILURE.REJECTED;
}

const failureOf = (error: unknown): PushFailure => {
  if (error instanceof SignInFailed) return error.reason;
  return (error as Error)?.name === 'TimeoutError'
    ? PUSH_FAILURE.TIMED_OUT
    : PUSH_FAILURE.UNAVAILABLE;
};

/** Firebase Cloud Messaging, HTTP v1. */
export class FcmClient {
  private readonly key;
  private readonly signInUrl: string;
  private readonly sendUrl: string;
  private access?: { token: Promise<string>; refreshAt: number };

  constructor(
    private readonly settings: FcmSettings,
    private readonly timeoutMs: number,
    private readonly now: () => number,
  ) {
    if (!settings.projectId || !settings.clientEmail) {
      throw new Error('FCM needs a project id and a service account email');
    }
    this.key = readPrivateKey(settings.privateKey, 'rsa', 'The FCM private key');
    this.signInUrl = settings.signInUrl ?? 'https://oauth2.googleapis.com/token';
    const api = settings.apiUrl ?? 'https://fcm.googleapis.com';
    this.sendUrl = `${api}/v1/projects/${encodeURIComponent(settings.projectId)}/messages:send`;
  }

  /** Undefined when Google accepted the message, otherwise why not. */
  async send(token: string, content: PushContent): Promise<PushFailure | undefined> {
    try {
      const used = await this.accessToken();
      let response = await this.post(token, content, used);
      if (response.status === 401) {
        // Refused before delivery, so trying once with a new sign-in cannot send twice.
        await response.body?.cancel();
        await this.forget(used);
        response = await this.post(token, content, await this.accessToken());
      }
      if (response.ok) {
        await response.body?.cancel();
        return undefined;
      }
      const body = (await response.json().catch(() => ({}))) as FcmError;
      return reasonFor(response.status, body);
    } catch (error) {
      return failureOf(error);
    }
  }

  /** Drops a refused sign-in, unless another send has already replaced it. */
  private async forget(refused: string): Promise<void> {
    const access = this.access;
    if (access && (await access.token) === refused && this.access === access) {
      this.access = undefined;
    }
  }

  private post(token: string, { title, body, data }: PushContent, accessToken: string) {
    return fetch(this.sendUrl, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token, notification: { title, body }, data } }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  /** One sign-in shared by everything being sent, renewed a minute before it ends. */
  private accessToken(): Promise<string> {
    if (this.access && this.now() < this.access.refreshAt) return this.access.token;
    const access = { token: this.signIn(), refreshAt: Number.POSITIVE_INFINITY };
    this.access = access;
    return access.token.catch((error: unknown) => {
      if (this.access === access) this.access = undefined;
      throw error;
    });
  }

  private async signIn(): Promise<string> {
    const issued = Math.floor(this.now() / 1000);
    const assertion = signJwt(
      {},
      {
        iss: this.settings.clientEmail,
        scope: SCOPE,
        aud: this.signInUrl,
        iat: issued,
        exp: issued + 3600,
      },
      this.key,
    );
    const response = await fetch(this.signInUrl, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new SignInFailed(
        response.status >= 500 || response.status === 429
          ? PUSH_FAILURE.UNAVAILABLE
          : PUSH_FAILURE.AUTHENTICATION,
      );
    }
    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new SignInFailed(PUSH_FAILURE.AUTHENTICATION);
    // The expiry is stored here, on the entry that is waiting for this answer.
    if (this.access) this.access.refreshAt = this.now() + ((body.expires_in ?? 3600) - 60) * 1000;
    return body.access_token;
  }
}
