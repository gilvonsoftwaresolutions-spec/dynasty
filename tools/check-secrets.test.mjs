import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scan } from './check-secrets.mjs';

const one = (path, text) => scan([{ path, text }]);

test('allows the public local development settings', () => {
  const text = [
    'DATABASE_URL=postgres://dynasty:dynasty_local@localhost:5432/dynasty_metro',
    'POSTGRES_PASSWORD: dynasty_local',
    'REDIS_URL=redis://localhost:6379',
  ].join('\n');
  assert.deepEqual(one('.env.example', text), []);
});

for (const [name, text] of [
  ['a private key', '-----BEGIN RSA PRIVATE KEY-----'],
  ['an AWS key', 'key = "AKIAABCDEFGHIJKLMNOP"'],
  ['a password inside an address', 'DATABASE_URL=postgres://app:Tr0ub4dor9xK@db.prod.internal/x'],
  ['a named secret in a file', 'MPESA_CONSUMER_SECRET=aB3dE5gH7jK9mN1pQ3'],
  ['a named secret in code', "const apiKey = 'q8w7e6r5t4y3u2i1o0p9';"],
]) {
  test(`refuses ${name}`, () => {
    assert.equal(one('src/a.ts', text).length, 1);
  });
}

test('refuses a committed .env file but not .env.example', () => {
  assert.equal(one('apps/api/.env', 'A=1').length, 1);
  assert.equal(one('.env.local', 'A=1').length, 1);
  assert.equal(one('.env.example', 'A=1').length, 0);
});

test('allows a line marked "secret-scan: allow"', () => {
  const text = "const token = 'abcdefghijklmnop1234'; // secret-scan: allow";
  assert.deepEqual(one('src/a.test.ts', text), []);
});

test('reports the place and kind but never the secret', () => {
  const [report] = one('src/a.ts', '\n\nconst password = "VerySecretValue12345";');
  assert.match(report, /^src\/a\.ts:3: secret value in a setting$/);
  assert.ok(!report.includes('VerySecretValue12345'));
});
