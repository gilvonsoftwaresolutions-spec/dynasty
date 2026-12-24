import { connect, type ClientHttp2Session } from 'node:http2';
import {
  apnsPayload,
  PUSH_FAILURE,
  type PushContent,
  type PushFailure,
} from '../../domain/push.js';
import { readPrivateKey, signJwt } from './jwt.js';

/** From the Apple developer account. */
export interface ApnsSettings {
  teamId: string;
  keyId: string;
  /** The contents of the .p8 key file. */
  privateKey: string;
  /** Bundle ids of the iPhone apps (customer, and rider/driver). */
  topics: string[];
  /** Must match how the app was built, or Apple calls good tokens bad. */
  environment: 'production' | 'sandbox';
  /** Only tests change this. */
  origin?: string;
}

const ORIGINS = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};

// Apple accepts a provider token for up to 60 minutes, and objects to a new one within 20.
const RENEW_AFTER_MS = 50 * 60_000;
const EARLIEST_RENEW_MS = 20 * 60_000;

interface Answer {
  status: number;
  reason: string;
}

function reasonFor({ status, reason }: Answer): PushFailure {
  if (status === 410 || reason === 'BadDeviceToken') return PUSH_FAILURE.INVALID_TOKEN;
  if (status === 403) return PUSH_FAILURE.AUTHENTICATION;
  if (status === 429) return PUSH_FAILURE.RATE_LIMITED;
  if (status >= 500) return PUSH_FAILURE.UNAVAILABLE;
  return PUSH_FAILURE.REJECTED;
}

class TimedOut extends Error {}

/** Apple Push Notification service, over one shared HTTP/2 connection. */
export class ApnsClient {
  private readonly key;
  private readonly origin: string;
  private session?: ClientHttp2Session;
  private provider?: { token: string; issuedAt: number };

  constructor(
    private readonly settings: ApnsSettings,
    private readonly timeoutMs: number,
    private readonly now: () => number,
  ) {
    if (!settings.teamId || !settings.keyId) throw new Error('APNs needs a team id and a key id');
    if (!settings.topics?.length || settings.topics.some((topic) => !topic)) {
      throw new Error('APNs needs the bundle id of at least one app');
    }
    if (!Object.hasOwn(ORIGINS, settings.environment)) {
      throw new Error('APNs environment must be "production" or "sandbox"');
    }
    this.key = readPrivateKey(settings.privateKey, 'ec', 'The APNs private key');
    this.origin = settings.origin ?? ORIGINS[settings.environment];
  }

  /** Undefined when Apple accepted the message, otherwise why not. */
  async send(token: string, content: PushContent): Promise<PushFailure | undefined> {
    const payload = apnsPayload(content);
    try {
      // The token does not say which app it came from, so each app is tried in turn.
      for (const topic of this.settings.topics) {
        const used = this.providerToken();
        let answer = await this.post(token, topic, used.token, payload);
        const expired = answer.reason === 'ExpiredProviderToken';
        if (expired && this.now() - used.issuedAt >= EARLIEST_RENEW_MS) {
          if (this.provider === used) this.provider = undefined;
          answer = await this.post(token, topic, this.providerToken().token, payload);
        }
        if (answer.status === 200) return undefined;
        if (answer.reason !== 'DeviceTokenNotForTopic') return reasonFor(answer);
      }
      // No app matched. This may be a wrong bundle id here, so the token is not called invalid.
      return PUSH_FAILURE.REJECTED;
    } catch (error) {
      return error instanceof TimedOut ? PUSH_FAILURE.TIMED_OUT : PUSH_FAILURE.UNAVAILABLE;
    }
  }

  close(): void {
    this.session?.close();
    this.session = undefined;
  }

  private providerToken(): { token: string; issuedAt: number } {
    const now = this.now();
    if (!this.provider || now - this.provider.issuedAt >= RENEW_AFTER_MS) {
      const { teamId, keyId } = this.settings;
      const claims = { iss: teamId, iat: Math.floor(now / 1000) };
      this.provider = { token: signJwt({ kid: keyId }, claims, this.key), issuedAt: now };
    }
    return this.provider;
  }

  private connection(): ClientHttp2Session {
    if (this.session && !this.session.closed && !this.session.destroyed) return this.session;
    const session = connect(this.origin);
    const drop = () => {
      if (this.session === session) this.session = undefined;
    };
    // Each request reports its own error; this listener stops the process from crashing.
    session.on('error', drop);
    session.on('goaway', drop);
    session.on('close', drop);
    return (this.session = session);
  }

  private post(device: string, topic: string, jwt: string, payload: string): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const session = this.connection();
      const stream = session.request({
        ':method': 'POST',
        ':path': `/3/device/${device}`,
        authorization: `bearer ${jwt}`,
        'apns-topic': topic,
        'apns-push-type': 'alert',
        'content-type': 'application/json',
      });
      const timer = setTimeout(() => {
        reject(new TimedOut());
        stream.close();
        // A silent connection is not used again.
        if (this.session === session) this.close();
      }, this.timeoutMs);
      let status = 0;
      let body = '';
      stream.setEncoding('utf8');
      stream.on('response', (headers) => (status = Number(headers[':status'])));
      stream.on('data', (chunk: string) => (body += chunk));
      stream.on('error', reject);
      stream.on('close', () => {
        clearTimeout(timer);
        if (!status) return reject(new Error('APNs closed the request without an answer'));
        let reason = '';
        try {
          reason = (JSON.parse(body) as { reason?: string }).reason ?? '';
        } catch {
          // A successful answer has no body.
        }
        resolve({ status, reason });
      });
      stream.end(payload);
    });
  }
}
