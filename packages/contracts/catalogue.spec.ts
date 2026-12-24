import { describe, expect, it } from 'vitest';
import openapi from './openapi.json' with { type: 'json' };
import {
  ACCESS_MARKERS,
  DomainError,
  ERROR_CODES,
  EVENT_CATALOGUE,
  EVENT_NAMES,
  REQUEST_STATUSES,
  ROLES,
  STAFF_ROLES,
  UNRESOLVED_ACCESS_WORDS,
  createEnvelope,
  isErrorCode,
  isEventName,
  toApiError,
} from './index.js';

type Operation = Record<string, unknown> & { operationId: string; parameters?: { name: string }[] };

const operations = Object.entries(openapi.paths).flatMap(([path, item]) =>
  Object.entries(item as Record<string, Operation>).map(([method, operation]) => ({
    path,
    method,
    operation,
  })),
);

describe('event catalogue', () => {
  it('has only names written as group.event_name', () => {
    for (const name of EVENT_NAMES) expect(name).toMatch(/^[a-z]+\.[a-z_]+$/);
  });

  it('names the guide task that publishes each event', () => {
    for (const info of Object.values(EVENT_CATALOGUE)) expect(info.tasks.length).toBeGreaterThan(0);
  });

  it('recognises event names and wraps an event in an envelope', () => {
    expect(isEventName('request.completed')).toBe(true);
    expect(isEventName('request.invented')).toBe(false);
    const envelope = createEnvelope({
      id: 'e1',
      type: 'request.completed',
      occurredAt: '2026-12-21T12:00:00+03:00',
      payload: { requestId: 'r1' },
    });
    expect(envelope).toEqual({
      id: 'e1',
      type: 'request.completed',
      version: 1,
      occurredAt: '2026-12-21T12:00:00+03:00',
      payload: { requestId: 'r1' },
    });
  });
});

describe('error codes, roles and statuses', () => {
  it('has unique error codes written in capitals', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
    for (const code of ERROR_CODES) expect(code).toMatch(/^[A-Z]+(_[A-Z]+)*$/);
    expect(isErrorCode('INVALID_STATE')).toBe(true);
    expect(isErrorCode('SOMETHING_ELSE')).toBe(false);
  });

  it('turns a DomainError into the JSON error body', () => {
    const error = new DomainError('QUOTE_EXPIRED', 'Quote expired', { quoteId: 'q1' });
    expect(toApiError(error)).toEqual({
      error: { code: 'QUOTE_EXPIRED', message: 'Quote expired', details: { quoteId: 'q1' } },
    });
  });

  it('keeps staff roles inside the roles list, and lists have no duplicates', () => {
    for (const role of STAFF_ROLES) expect(ROLES).toContain(role);
    expect(new Set(ROLES).size).toBe(ROLES.length);
    expect(new Set(REQUEST_STATUSES).size).toBe(REQUEST_STATUSES.length);
  });
});

describe('OpenAPI skeleton', () => {
  const knownAccess = new Set<string>([...ROLES, ...ACCESS_MARKERS, ...UNRESOLVED_ACCESS_WORDS]);

  it('is OpenAPI 3.1 and keeps the health check marked as built', () => {
    expect(openapi.openapi).toBe('3.1.0');
    const health = operations.find((o) => o.path === '/api/v1/health' && o.method === 'get');
    expect(health?.operation['x-implemented']).toBe(true);
  });

  it('puts every address under /api/v1', () => {
    for (const { path } of operations) expect(path.startsWith('/api/v1/')).toBe(true);
  });

  it('gives every operation a unique id', () => {
    const ids = operations.map((o) => o.operation.operationId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('says who may call each operation, using only known roles', () => {
    for (const { path, method, operation } of operations) {
      const roles = operation['x-roles'] as string[] | undefined;
      const described = roles ?? operation['x-external-callers'] ?? operation['x-roles-missing'];
      expect(described, `${method} ${path}`).toBeTruthy();
      for (const role of roles ?? [])
        expect(knownAccess.has(role), `${method} ${path}: ${role}`).toBe(true);
    }
  });

  it('declares every {parameter} in a path', () => {
    for (const { path, method, operation } of operations) {
      const declared = (operation.parameters ?? []).map((p) => p.name).sort();
      const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      expect(declared, `${method} ${path}`).toEqual(inPath);
    }
  });

  it('lists exactly the shared error codes', () => {
    expect(openapi.components.schemas.ErrorBody.properties.code.enum).toEqual([...ERROR_CODES]);
  });
});
