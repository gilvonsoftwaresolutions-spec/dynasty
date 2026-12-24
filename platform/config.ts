import { z } from 'zod';

/** The password written in docker-compose.yml and .env.example. It is public, so never real. */
const LOCAL_DEV_PASSWORD = 'dynasty_local';
const THIS_COMPUTER = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const optionalUrl = (protocol: RegExp) =>
  z.preprocess((value) => (value === '' ? undefined : value), z.url({ protocol }).optional());

const optionalText = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().optional(),
);

/** At most `limit` requests in `windowSeconds`. */
export interface RateLimitRule {
  limit: number;
  windowSeconds: number;
}

const RATE = /^([1-9][0-9]{0,8})\/([1-9][0-9]{0,8})$/;
const ROUTE = /^(GET|POST|PUT|PATCH|DELETE) \/api\/v1\/\S+$/;

/** "20/60" is 20 requests in 60 seconds. */
function parseRate(text: unknown): RateLimitRule | undefined {
  const match = typeof text === 'string' ? RATE.exec(text) : null;
  return match ? { limit: Number(match[1]), windowSeconds: Number(match[2]) } : undefined;
}

const defaultRate = z
  .string()
  .default('')
  .transform((value, ctx) => {
    if (value === '') return undefined;
    const rule = parseRate(value);
    if (!rule) {
      ctx.addIssue({ code: 'custom', message: 'write it as requests/seconds' });
    }
    return rule;
  });

const routeRates = z
  .string()
  .default('')
  .transform((value, ctx) => {
    const rules: Record<string, RateLimitRule | false> = {};
    if (value === '') return rules;
    let data: unknown;
    try {
      data = JSON.parse(value);
    } catch {
      data = null;
    }
    let ok = typeof data === 'object' && data !== null && !Array.isArray(data);
    for (const [route, text] of Object.entries(ok ? (data as object) : {})) {
      const rule = text === 'off' ? false : parseRate(text);
      if (!ROUTE.test(route) || rule === undefined) ok = false;
      else rules[route] = rule;
    }
    if (!ok) {
      ctx.addIssue({
        code: 'custom',
        message: 'must be JSON such as {"METHOD /api/v1/path":"requests/seconds" or "off"}',
      });
    }
    return rules;
  });

const schema = z
  .object({
    APP_ENV: z.enum(['development', 'test', 'staging', 'production']),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    // Optional. An empty value means "not set".
    ALERT_WEBHOOK_URL: optionalUrl(/^https$/),
    API_HEALTH_URL: optionalUrl(/^https?$/),
    // Optional. The numbers are a business decision, so none are built in.
    RATE_LIMIT_DEFAULT: defaultRate,
    RATE_LIMIT_ROUTES: routeRates,
    // Signs access tokens (task 5). The API needs it on servers; empty is fine elsewhere.
    AUTH_TOKEN_SECRET: optionalText,
    // Protects the second-factor secrets of staff (task 8). The API needs it on servers. Changing
    // it makes every enrolment unreadable.
    MFA_SECRET_KEY: optionalText,
    // Uploaded files (task 219). Both may be left empty in development and tests.
    FILES_DIR: optionalText,
    FILE_URL_SECRET: optionalText,
    // Outgoing email over SMTP (tasks 159 and 2). Set all five, or none: then nothing is sent.
    SMTP_HOST: optionalText,
    SMTP_PORT: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.coerce.number().int().min(1).max(65535).optional(),
    ),
    SMTP_USER: optionalText,
    SMTP_PASSWORD: optionalText,
    EMAIL_FROM: optionalText,
    // Outgoing SMS through Africa's Talking (tasks 158 and 3). Username and key: both or neither.
    SMS_USERNAME: optionalText,
    SMS_API_KEY: optionalText,
    SMS_SENDER_ID: optionalText,
  })
  .superRefine((env, ctx) => {
    if (env.AUTH_TOKEN_SECRET && env.AUTH_TOKEN_SECRET.length < 32) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_TOKEN_SECRET'],
        message: 'needs at least 32 random characters',
      });
    }
  })
  .superRefine((env, ctx) => {
    if (env.MFA_SECRET_KEY && env.MFA_SECRET_KEY.length < 32) {
      ctx.addIssue({
        code: 'custom',
        path: ['MFA_SECRET_KEY'],
        message: 'needs at least 32 random characters',
      });
    }
  })
  .superRefine((env, ctx) => {
    if (!env.SMS_USERNAME && !env.SMS_API_KEY && !env.SMS_SENDER_ID) return;
    for (const name of ['SMS_USERNAME', 'SMS_API_KEY'] as const) {
      if (!env[name]) {
        ctx.addIssue({ code: 'custom', path: [name], message: 'needed to send SMS' });
      }
    }
  })
  .superRefine((env, ctx) => {
    const names = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'EMAIL_FROM'] as const;
    if (names.every((name) => env[name] === undefined)) return;
    for (const name of names.filter((n) => env[n] === undefined)) {
      ctx.addIssue({ code: 'custom', path: [name], message: 'set all email settings, or none' });
    }
  })
  .superRefine((env, ctx) => {
    // Extra rules for servers that real people use. Local and test runs stay easy.
    if (env.APP_ENV !== 'staging' && env.APP_ENV !== 'production') return;
    const problem = (setting: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [setting], message });

    const database = new URL(env.DATABASE_URL);
    if (THIS_COMPUTER.has(database.hostname)) {
      problem('DATABASE_URL', 'must not point at this computer');
    }
    if (!database.password || decodeURIComponent(database.password) === LOCAL_DEV_PASSWORD) {
      problem('DATABASE_URL', 'needs a real password, not the local development one');
    }
    if (THIS_COMPUTER.has(new URL(env.REDIS_URL).hostname)) {
      problem('REDIS_URL', 'must not point at this computer');
    }
    if (env.CORS_ORIGINS.length === 0 || env.CORS_ORIGINS.some((o) => !o.startsWith('https://'))) {
      problem('CORS_ORIGINS', 'must list the website addresses, each starting with https://');
    }
    if (!env.FILES_DIR?.startsWith('/')) {
      problem('FILES_DIR', 'must be the full path of the folder that is backed up');
    }
    if ((env.FILE_URL_SECRET?.length ?? 0) < 32) {
      problem('FILE_URL_SECRET', 'needs at least 32 random characters');
    }
  });

export type AppConfig = z.infer<typeof schema>;

/** Every setting the system reads. Each one must also appear in .env.example. */
export const settingNames: readonly string[] = Object.keys(schema.shape);

/**
 * Reads settings from the environment and stops start-up if any are missing or wrong.
 * The error names the settings and says what is wrong, but never prints a value.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = new Map<string, string[]>();
    for (const issue of result.error.issues) {
      const name = issue.path.join('.') || '(settings)';
      const reasons = problems.get(name) ?? [];
      // Only our own rule messages are shown; library messages might repeat a value.
      if (issue.code === 'custom') reasons.push(issue.message);
      problems.set(name, reasons);
    }
    const lines = [...problems].map(([name, reasons]) =>
      reasons.length ? `${name} (${reasons.join('; ')})` : name,
    );
    throw new Error(`Missing or invalid settings: ${lines.join(', ')}. See .env.example.`);
  }
  return Object.freeze(result.data);
}
