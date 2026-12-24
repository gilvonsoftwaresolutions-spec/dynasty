const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The API address up to and including `/api/v1`, or null when it cannot be used: empty, not an
 * address, still a `.invalid` placeholder, or without HTTPS on another computer.
 */
export function parseApiUrl(value: string | undefined): string | null {
  let url: URL;
  try {
    url = new URL((value ?? '').trim());
  } catch {
    return null;
  }
  if (!url.hostname || url.hostname.endsWith('.invalid')) return null;
  const secure = url.protocol === 'https:';
  const local = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if (!secure && !local) return null;
  if (url.search || url.hash || url.username || url.password) return null;
  return url.href.replace(/\/+$/, '');
}

// Written out in full so that Next.js can put the value into the browser code at build time.
export const apiUrl = parseApiUrl(process.env.NEXT_PUBLIC_API_URL);
