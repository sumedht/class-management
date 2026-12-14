import type { SessionUser } from '@kc/shared';

/**
 * Who is signed in, for routing and showing the right menus. The real proof of sign-in is the
 * httpOnly session cookie the server sets; this only caches the profile from /api/v1/auth/me so
 * the app can route instantly on reload. The server re-checks every request.
 */
const KEY = 'kc.session';
let current: SessionUser | null = read();
const listeners = new Set<() => void>();

function read(): SessionUser | null {
  try {
    const raw = localStorage.getItem(KEY) ?? sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

export const session = {
  get: () => current,
  set(user: SessionUser | null, persist = true) {
    current = user;
    localStorage.removeItem(KEY);
    sessionStorage.removeItem(KEY);
    if (user) (persist ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(user));
    listeners.forEach((l) => l());
  },
  /** Updates the cached profile without changing where it is kept. */
  refresh(user: SessionUser) {
    this.set(user, localStorage.getItem(KEY) !== null || sessionStorage.getItem(KEY) === null);
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
