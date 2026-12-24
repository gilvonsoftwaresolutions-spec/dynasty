/** The account types a person may register. Staff accounts come only by invitation (task 6). */
export const REGISTRABLE_ACCOUNT_TYPES = ['customer', 'rider', 'driver', 'restaurant'] as const;

export const PASSWORD_MIN_LENGTH = 8;
/** A limit, so that hashing a huge text cannot be used to overload the server. */
export const PASSWORD_MAX_LENGTH = 128;

export const normalizeEmail = (text: string): string => text.trim().toLowerCase();

/**
 * One way to write each number: "+254712345678". Kenyan numbers may be typed as 07.., 01.. or
 * 254..; numbers from other countries must start with "+". Returns undefined if not a number.
 */
export function normalizePhone(text: string): string | undefined {
  let phone = text.replace(/[\s()-]/g, '');
  if (/^0[17]\d{8}$/.test(phone)) phone = `+254${phone.slice(1)}`;
  else if (/^254[17]\d{8}$/.test(phone)) phone = `+${phone}`;
  if (phone.startsWith('+254')) return /^\+254[17]\d{8}$/.test(phone) ? phone : undefined;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : undefined;
}
