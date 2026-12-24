// Module 22 (task 223): removes secrets and personal data before anything is logged or sent.

export const MASK = '[masked]';

/** Field names whose whole value is hidden. Compared without case, `_` and `-`. */
const PRIVATE_FIELD =
  /passw|passcode|passkey|secret|token|authorization|cookie|credential|apikey|otp|^pin$|pin(code|hash)$|phone|msisdn|mobile|partya|email|^name$|(first|last|full|middle|customer|recipient|sender|contact|account)name|address|nationalid|idnumber|dateofbirth|^dob$|latitude|longitude|^(lat|lng|lon)$|^location$|accountnumber|cardnumber|cvv|databaseurl|redisurl|webhook/;

// Patterns for secrets and personal data inside ordinary text.
const TEXT_RULES: [RegExp, string][] = [
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@"']+@/gi, `$1${MASK}@`], // password inside an address
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${MASK}`],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, MASK], // sign-in token (JWT)
  [
    /\b(password|passwd|secret|token|api[_-]?key|passkey|otp|pin)\b(["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi,
    `$1$2${MASK}`,
  ],
  [/[A-Z0-9._%+-]+(@|%40)[A-Z0-9.-]+\.[A-Z]{2,}/gi, MASK], // email
  // Kenyan numbers (07.., 01.., 254..), with or without spaces, then any other +number.
  [/(?<![\w-])(\+?254|0)[ -]?[17]\d{2}[ -]?\d{3}[ -]?\d{3}(?![\w-])/g, MASK],
  [/(?<![\w-])\+\d{8,15}(?![\w-])/g, MASK],
];

export function maskText(text: string): string {
  return TEXT_RULES.reduce((result, [pattern, to]) => result.replace(pattern, to), text);
}

const isPrivate = (field: string) => PRIVATE_FIELD.test(field.toLowerCase().replace(/[_-]/g, ''));

/** A safe copy of any value. The original is not changed. */
export function mask(value: unknown, depth = 0, seen = new Set<object>()): unknown {
  if (typeof value === 'string') return maskText(value);
  if (typeof value === 'bigint') return maskText(value.toString());
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  // An error's message often repeats the data that caused it, so only its type is kept.
  if (value instanceof Error) return { error: value.name };
  if (ArrayBuffer.isView(value)) return '[binary]';
  if (seen.has(value)) return '[circular]';
  if (depth >= 6) return '[too deep]';
  seen.add(value);
  let result: unknown;
  if (Array.isArray(value)) {
    result = value.map((item) => mask(item, depth + 1, seen));
  } else if (value instanceof Map || value instanceof Set) {
    result = `[${value instanceof Map ? 'map' : 'set'} of ${value.size}]`;
  } else {
    result = Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        maskText(key),
        isPrivate(key) ? MASK : mask(item, depth + 1, seen),
      ]),
    );
  }
  seen.delete(value);
  return result;
}
