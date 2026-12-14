import { describe, expect, it } from 'vitest';
import { client, signIn, useApp } from './helpers';

const ctx = useApp();
const login = (
  username: string,
  password: string,
  as = 'owner',
  headers = { 'x-requested-with': 't' },
) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers,
    payload: { username, password, keepSignedIn: false, as },
  });

describe('login and sessions', () => {
  it('signs in the owner with an httpOnly cookie and never returns the token in the body', async () => {
    const res = await login('owner', 'owner123');
    expect(res.statusCode).toBe(200);
    const c = res.cookies.find((x) => x.name === 'kc_session')!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe('Lax');
    expect(res.json().user.role).toBe('owner');
    expect(res.body).not.toContain(c.value);
  });

  it('gives the same message for a wrong password and an unknown user', async () => {
    const a = await login('owner', 'nope');
    const b = await login('nobody', 'nope');
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.json().error.message).toBe(b.json().error.message);
  });

  it('accepts a teacher mobile number with +91 and spaces', async () => {
    const res = await login('+91 98220 12345', '1234', 'teacher');
    expect(res.statusCode).toBe(200);
    expect(res.json().user.role).toBe('teacher');
  });

  it('locks an account for 15 minutes after 5 wrong attempts', async () => {
    for (let i = 0; i < 5; i++)
      expect((await login('9822054321', '0000', 'teacher')).statusCode).toBe(401);
    const locked = await login('9822054321', '1234', 'teacher');
    expect(locked.statusCode).toBe(429);
  });

  it('rejects a login without the CSRF header', async () => {
    const res = await login('owner', 'owner123', 'owner', {} as never);
    expect(res.statusCode).toBe(403);
  });

  it('ends the session on logout', async () => {
    const me = await signIn(ctx.app, 'owner', 'owner123');
    expect((await me.get('/auth/me')).status).toBe(200);
    expect((await me.post('/auth/logout')).status).toBe(200);
    expect((await me.get('/auth/me')).status).toBe(401);
  });

  it('refuses requests without a session', async () => {
    const anon = client(ctx.app);
    expect((await anon.get('/students')).status).toBe(401);
    expect((await anon.get('/dashboard')).status).toBe(401);
  });

  it('signs a parent in with roll number and PIN, scoped to their child', async () => {
    const parent = await signIn(ctx.app, 'kc11a-003', '1234', 'parent');
    const o = await parent.get('/parent/overview');
    expect(o.status).toBe(200);
    expect(o.body.student.rollNo).toBe('KC11A-003');
    expect((await parent.get('/students')).status).toBe(403);
  });
});
