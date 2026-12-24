// "The shared Idempotency port, stored by Module 22, on all create operations" (task 46).
// Cleaning up expired keys is part of the schema task (452). Signature PROPOSED.
export interface IdempotencyStore {
  /**
   * Runs `operation` once per (scope, key). A repeat with the same scope and key does not run it
   * again: it returns the first result with `replayed: true`. Rejects when the key is empty.
   *
   * `fingerprint` stands for what was asked. A repeat with a different one is refused with a
   * `CONFLICT` DomainError (task 46).
   */
  execute<T>(
    scope: string,
    key: string,
    operation: () => Promise<T>,
    fingerprint?: string,
  ): Promise<{ result: T; replayed: boolean }>;
}
