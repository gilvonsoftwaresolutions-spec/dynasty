// What may be stored in a log that nobody can edit afterwards.
import { mask } from '@dm/platform';

/** The same mark that the shared masking writes. */
const MASK = '[masked]';

/** Secret field names that the shared masking of Module 22 does not name. */
const MORE_SECRETS = /^(codes?|salt|pwd)$|hash$|recovery|privatekey|signingkey|signature/;

const clean = (text: string) => text.replace(/\0/g, '').replace(/\p{Surrogate}/gu, '\uFFFD');

function tidy(value: unknown): unknown {
  if (typeof value === 'string') return clean(value);
  if (Array.isArray(value)) return value.map(tidy);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      clean(key),
      MORE_SECRETS.test(key.toLowerCase().replace(/[_-]/g, '')) ? MASK : tidy(item),
    ]),
  );
}

/** A copy with secrets and personal data hidden, which PostgreSQL can store as jsonb. */
export function withoutSecrets(values: object): Record<string, unknown> {
  return tidy(mask(values)) as Record<string, unknown>;
}
