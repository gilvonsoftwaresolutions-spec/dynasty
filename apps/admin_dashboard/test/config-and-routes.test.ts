import { describe, expect, it } from 'vitest';
import { parseApiUrl } from '@/shared/config/api-url';
import { safeNext, signInPath } from '@/shared/router/routes';

describe('API address', () => {
  it.each([
    ['https://api.dynasty.co.ke/api/v1/', 'https://api.dynasty.co.ke/api/v1'],
    ['http://localhost:4000/api/v1', 'http://localhost:4000/api/v1'],
    ['http://127.0.0.1:4000/api/v1', 'http://127.0.0.1:4000/api/v1'],
  ])('accepts %s', (value, expected) => expect(parseApiUrl(value)).toBe(expected));

  it.each([
    undefined,
    '',
    'api.dynasty.co.ke',
    'http://api.dynasty.co.ke/api/v1',
    'https://staging.example.invalid/api/v1',
    'https://user:pw@api.dynasty.co.ke', // secret-scan: allow
    'https://api.dynasty.co.ke/api/v1?x=1',
  ])('refuses %s', (value) => expect(parseApiUrl(value)).toBeNull());
});

describe('routes', () => {
  it('remembers the page to return to', () => {
    expect(signInPath('/')).toBe('/sign-in');
    expect(signInPath('/refunds?tab=1')).toBe('/sign-in?next=%2Frefunds%3Ftab%3D1');
    expect(safeNext('/refunds?tab=1')).toBe('/refunds?tab=1');
  });

  it.each([
    null,
    'https://evil.example',
    '//evil.example/x',
    '/\\evil.example',
    '/.//evil.example',
    'javascript:alert(1)',
    '/sign-in',
    '/sign-in?next=/refunds',
  ])('never leaves the website or loops: %s', (next) => expect(safeNext(next)).toBe('/'));
});
