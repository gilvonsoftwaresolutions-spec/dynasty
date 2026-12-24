/** Email when it has an "@", otherwise a phone number. The server checks it. */
export function identifierBody(text: string): { email: string } | { phone: string } {
  const value = text.trim();
  return value.includes('@') ? { email: value } : { phone: value };
}

const LABELS: Record<string, string> = {
  email: 'Email',
  phone: 'Phone number',
  password: 'Password', // secret-scan: allow (a label)
  code: 'Code',
};

/**
 * The server writes field errors to follow the field's name ("is wrong or already used"), except
 * those that are a full instruction ("give ...").
 */
export function fieldMessage(field: string, text: string): string {
  const label = LABELS[field];
  if (!label || text.startsWith('give ')) return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  return `${label} ${text}`;
}
