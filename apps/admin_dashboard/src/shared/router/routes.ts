/** Every address of the website. The menu's addresses are in modules/navigation. */
export const routes = {
  home: '/',
  signIn: '/sign-in',
} as const;

/** The sign-in address that brings the user back to `path` afterwards. */
export function signInPath(path: string): string {
  return path === routes.home ? routes.signIn : `${routes.signIn}?next=${encodeURIComponent(path)}`;
}

/** Where to go after sign-in. Only a page of this website, never another site. */
export function safeNext(next: string | null): string {
  if (!next) return routes.home;
  const base = 'http://portal.invalid';
  try {
    const url = new URL(next, base);
    const path = `${url.pathname}${url.search}${url.hash}`;
    const outside = url.origin !== base || path.startsWith('//');
    return outside || url.pathname === routes.signIn ? routes.home : path;
  } catch {
    return routes.home;
  }
}
