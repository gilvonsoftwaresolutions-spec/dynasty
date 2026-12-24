import type { IdempotencyStore } from '../ports/idempotency.js';
import { DomainError } from '../errors.js';
import type { Clock } from './clock.js';

interface Entry {
  result: Promise<unknown>;
  fingerprint: string | undefined;
  expiresAt: number;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly entries = new Map<string, Entry>();

  /** Keys are forgotten after `ttlSeconds` (default 24 hours). */
  constructor(
    private readonly now: Clock = () => new Date(),
    private readonly ttlSeconds = 24 * 60 * 60,
  ) {}

  async execute<T>(
    scope: string,
    key: string,
    operation: () => Promise<T>,
    fingerprint?: string,
  ): Promise<{ result: T; replayed: boolean }> {
    if (!key.trim()) throw new RangeError('The idempotency key is empty');
    const id = JSON.stringify([scope, key]);
    const existing = this.entries.get(id);
    if (existing && existing.expiresAt > this.now().getTime()) {
      if (fingerprint !== undefined && existing.fingerprint !== fingerprint) {
        throw new DomainError('CONFLICT', 'This Idempotency-Key was already used differently');
      }
      return { result: (await existing.result) as T, replayed: true };
    }
    const result = operation();
    const expiresAt = this.now().getTime() + this.ttlSeconds * 1000;
    this.entries.set(id, { result, fingerprint, expiresAt });
    try {
      return { result: await result, replayed: false };
    } catch (error) {
      this.entries.delete(id); // a failed attempt is not remembered
      throw error;
    }
  }
}
