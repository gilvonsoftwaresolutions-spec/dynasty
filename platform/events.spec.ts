// Bad input is refused before anything touches the database (task 220).
import { describe, expect, it } from 'vitest';
import { assertUniqueNames } from './consumer.js';
import { parseEvent } from './events.js';

const good = {
  id: '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b',
  type: 'user.registered',
  version: 1,
  occurredAt: '2026-12-22T12:00:00+03:00',
  payload: {},
};

describe('parseEvent', () => {
  it('accepts a good event', () => {
    expect(parseEvent(good)).toBe(good);
  });

  it.each([
    ['id', '7'],
    ['type', 'user.invented'],
    ['type', 'toString'],
    ['version', 0],
    ['occurredAt', '2026-12-22'],
    ['correlationId', 5],
    ['payload', []],
  ])('refuses a wrong %s', (field, value) => {
    expect(() => parseEvent({ ...good, [field]: value })).toThrow(
      expect.objectContaining({ code: 'VALIDATION_FAILED', details: { fields: [field] } }),
    );
  });

  it('refuses something that is not an object', () => {
    expect(() => parseEvent(null)).toThrow('not valid');
  });

  it('refuses two consumers with one name', () => {
    const consumer = { name: 'a', types: [], handle: async () => {} };
    expect(() => assertUniqueNames([consumer, consumer])).toThrow('same name');
  });
});
