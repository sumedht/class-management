import type { SessionUser } from '@kc/shared';

/**
 * Who is signed in. Mock version keeps the user in storage; the real API will use an
 * httpOnly session cookie and this will hold only the user profile from GET /api/v1/me.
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
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
