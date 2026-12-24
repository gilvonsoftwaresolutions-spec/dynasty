import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadConfig, settingNames } from './config.js';

const development = {
  APP_ENV: 'development',
  DATABASE_URL: 'postgres://dynasty:dynasty_local@localhost:5432/dynasty_metro',
  REDIS_URL: 'redis://localhost:6379',
};

const production = {
  APP_ENV: 'production',
  API_PORT: '4000',
  CORS_ORIGINS: 'https://admin.example.co.ke,https://restaurants.example.co.ke',
  DATABASE_URL: 'postgres://app:made-up-example-pass@db.example.internal:5432/dynasty_metro',
  REDIS_URL: 'rediss://cache.example.internal:6380',
  FILES_DIR: '/var/lib/dynasty/files',
  FILE_URL_SECRET: 'example-only-not-a-real-secret-0123456789',
};

function message(env: Record<string, string | undefined>): string {
  try {
    loadConfig(env);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('Expected loadConfig to refuse these settings');
}

function exampleFile(): Record<string, string> {
  const text = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
  return Object.fromEntries(
    text
      .split('\n')
      .filter((line) => line.trim() && !line.startsWith('#'))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
}

describe('loadConfig', () => {
  it('accepts a development setup and fills in defaults', () => {
    const config = loadConfig(development);
    expect(config.API_PORT).toBe(4000);
    expect(config.CORS_ORIGINS).toEqual([]);
  });

  it('accepts a complete production setup', () => {
    const config = loadConfig(production);
    expect(config.CORS_ORIGINS).toHaveLength(2);
  });

  it('refuses a short secret for signing access tokens, and allows none', () => {
    expect(loadConfig(development).AUTH_TOKEN_SECRET).toBeUndefined();
    expect(message({ ...development, AUTH_TOKEN_SECRET: 'short' })).toContain('AUTH_TOKEN_SECRET');
  });

  it('refuses a short key for second-factor secrets, and allows none here', () => {
    expect(loadConfig(development).MFA_SECRET_KEY).toBeUndefined();
    expect(message({ ...development, MFA_SECRET_KEY: 'short' })).toContain('MFA_SECRET_KEY');
  });

  it('lists every missing setting at once', () => {
    const text = message({});
    for (const name of ['APP_ENV', 'DATABASE_URL', 'REDIS_URL']) expect(text).toContain(name);
  });

  it.each([
    ['APP_ENV', 'prod'],
    ['API_PORT', 'abc'],
    ['API_PORT', '70000'],
    ['DATABASE_URL', 'mysql://u:example@localhost/db'],
    ['REDIS_URL', 'http://localhost:6379'],
  ])('refuses a bad %s (%s)', (name, value) => {
    expect(message({ ...development, [name]: value })).toContain(name);
  });

  it('never prints a setting value in its error', () => {
    const text = message({
      ...development,
      DATABASE_URL: 'mysql://admin:SuperSecret99-example@db.example.internal/x',
      API_PORT: 'SuperSecret99',
    });
    expect(text).not.toContain('SuperSecret99');
    expect(text).not.toContain('db.example.internal');
  });

  it('returns settings that cannot be changed later', () => {
    const config = loadConfig(development);
    expect(() => {
      (config as { API_PORT: number }).API_PORT = 1;
    }).toThrow();
  });

  describe.each(['staging', 'production'])('%s', (appEnv) => {
    const env = { ...production, APP_ENV: appEnv };

    it('refuses a database or Redis on this computer', () => {
      expect(message({ ...env, DATABASE_URL: development.DATABASE_URL })).toContain('DATABASE_URL');
      expect(message({ ...env, REDIS_URL: development.REDIS_URL })).toContain('REDIS_URL');
    });

    it('refuses the local development password or no password', () => {
      const dev = 'postgres://app:dynasty_local@db.example.internal:5432/dynasty_metro';
      const none = 'postgres://app@db.example.internal:5432/dynasty_metro';
      expect(message({ ...env, DATABASE_URL: dev })).toContain('real password');
      expect(message({ ...env, DATABASE_URL: none })).toContain('real password');
    });

    it('refuses empty or non-https website addresses', () => {
      expect(message({ ...env, CORS_ORIGINS: '' })).toContain('CORS_ORIGINS');
      expect(message({ ...env, CORS_ORIGINS: 'http://admin.example.co.ke' })).toContain(
        'CORS_ORIGINS',
      );
    });
  });
});

describe('file settings', () => {
  it.each(['staging', 'production'])('%s needs a backed-up folder and a long secret', (appEnv) => {
    const env = { ...production, APP_ENV: appEnv };
    expect(message({ ...env, FILES_DIR: '' })).toContain('FILES_DIR');
    expect(message({ ...env, FILES_DIR: 'files' })).toContain('FILES_DIR');
    expect(message({ ...env, FILE_URL_SECRET: 'short' })).toContain('FILE_URL_SECRET');
  });
});

describe('alert settings', () => {
  it('treats empty as not set', () => {
    const config = loadConfig({ ...development, ALERT_WEBHOOK_URL: '', API_HEALTH_URL: '' });
    expect(config.ALERT_WEBHOOK_URL).toBeUndefined();
    expect(config.API_HEALTH_URL).toBeUndefined();
  });

  it('refuses a webhook that is not https, without showing it', () => {
    const text = message({ ...development, ALERT_WEBHOOK_URL: 'http://hooks.example.test/abc' });
    expect(text).toContain('ALERT_WEBHOOK_URL');
    expect(text).not.toContain('abc');
  });
});

describe('.env.example', () => {
  it('is a valid development setup', () => {
    expect(() => loadConfig(exampleFile())).not.toThrow();
  });

  it('lists every setting the system reads', () => {
    expect(Object.keys(exampleFile()).sort()).toEqual([...settingNames].sort());
  });
});

describe('email settings', () => {
  const base = {
    APP_ENV: 'development',
    DATABASE_URL: 'postgres://dynasty:dynasty_local@localhost:5432/dynasty_metro',
    REDIS_URL: 'redis://localhost:6379',
  };

  it('accepts all five or none, and names what is missing', () => {
    expect(() => loadConfig({ ...base, SMTP_HOST: '', SMTP_PORT: '' })).not.toThrow();
    expect(() => loadConfig({ ...base, SMTP_HOST: 'mail.example.com' })).toThrow(/SMTP_PASSWORD/);
  });

  it('needs both the SMS username and key, or neither', () => {
    expect(() => loadConfig({ ...base, SMS_USERNAME: '', SMS_API_KEY: '' })).not.toThrow();
    expect(() => loadConfig({ ...base, SMS_USERNAME: 'sandbox' })).toThrow(/SMS_API_KEY/);
  });
});
