/** Owner reset by email link, and the owner giving a teacher a new PIN. */
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config';
import { createMailer } from '../src/lib/mail';
import { all, signIn, useApp } from './helpers';

const sent: { subject: string; text: string }[] = [];
const ctx = useApp(async (m) => {
  sent.push(m);
});
let password = 'owner123';
beforeEach(async () => {
  sent.length = 0;
  await ctx.db.execute(sql`delete from password_resets`);
});

let ip = 1;
/** Each call from its own address, so the per-address limit is not what we are testing. */
const post = (url: string, payload: object, remoteAddress = `10.0.0.${ip++}`) =>
  ctx.app.inject({
    method: 'POST',
    url: '/api/v1' + url,
    remoteAddress,
    headers: { 'x-requested-with': 'test' },
    payload,
  });
const ask = (username = 'owner') => post('/auth/forgot-password', { username });
const use = (token: string, pw: string) => post('/auth/reset-password', { token, password: pw });
const lastToken = () => /\/reset-password#(\S+)/.exec(sent.at(-1)!.text)![1]!;

describe('owner password reset', () => {
  it('emails a link that sets the password once and signs every device out', async () => {
    const device = await signIn(ctx.app, 'owner', password);
    expect((await ask(' OWNER ')).statusCode).toBe(200);
    expect(sent).toHaveLength(1);
    const token = lastToken();
    // The database keeps only a hash, so a leaked copy cannot be used to sign in.
    const [row] = await ctx.db.execute<{ token_hash: string }>(
      sql`select token_hash from password_resets`,
    );
    expect(row!.token_hash).not.toBe(token);

    expect((await use(token, 'brand-new-1')).statusCode).toBe(200);
    expect(sent.at(-1)!.subject).toMatch(/was changed/);
    expect((await device.get('/auth/me')).status).toBe(401);
    await expect(signIn(ctx.app, 'owner', password)).rejects.toThrow('401');
    password = 'brand-new-1';
    await signIn(ctx.app, 'owner', password);

    expect((await use(token, 'second-try-1')).statusCode).toBe(422);
    await signIn(ctx.app, 'owner', password);
  });

  it('lets only one of two simultaneous uses of a link through', async () => {
    await ask();
    const token = lastToken();
    const r = await Promise.all([use(token, 'parallel-1'), use(token, 'parallel-2')]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 422]);
    password = r[0].statusCode === 200 ? 'parallel-1' : 'parallel-2';
    await signIn(ctx.app, 'owner', password);
  });

  it('cancels older links when one is used', async () => {
    await ask();
    const older = lastToken();
    await ask();
    expect((await use(lastToken(), 'newest-pass')).statusCode).toBe(200);
    password = 'newest-pass';
    expect((await use(older, 'older-pass')).statusCode).toBe(422);
  });

  it('refuses an expired link, a made-up link and a short password', async () => {
    await ask();
    const token = lastToken();
    const short = await use(token, 'short');
    expect(short.statusCode).toBe(422);
    expect(short.json().error.fields.password).toMatch(/8 characters/);
    expect((await use('x'.repeat(43), 'long-enough')).statusCode).toBe(422);
    await ctx.db.execute(sql`update password_resets set expires_at = now() - interval '1 second'`);
    expect((await use(token, 'long-enough')).statusCode).toBe(422);
    await signIn(ctx.app, 'owner', password);
  });

  it('answers the same for unknown users and teachers, and emails nothing', async () => {
    const known = await ask();
    sent.length = 0;
    for (const u of ['nobody', '9822012345']) {
      const r = await ask(u);
      expect([r.statusCode, r.body]).toEqual([known.statusCode, known.body]);
    }
    expect(sent).toHaveLength(0);
  });

  it('sends at most 3 emails an hour, and limits one address', async () => {
    for (let i = 0; i < 5; i++) expect((await ask()).statusCode).toBe(200);
    expect(sent).toHaveLength(3);
    const codes = [];
    for (let i = 0; i < 6; i++)
      codes.push((await post('/auth/forgot-password', { username: 'x' }, '10.9.9.9')).statusCode);
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('unlocks an account that was locked by wrong passwords', async () => {
    for (let i = 0; i < 5; i++) await signIn(ctx.app, 'owner', 'wrong').catch(() => {});
    await expect(signIn(ctx.app, 'owner', password)).rejects.toThrow('429');
    await ask();
    await use(lastToken(), 'unlocked-now');
    password = 'unlocked-now';
    await signIn(ctx.app, 'owner', password);
  });
});

describe('email settings', () => {
  const env = { DATABASE_URL: 'postgres://x@localhost/x' };
  it('is off until every setting is there', () => {
    const prod = { ...env, NODE_ENV: 'production', COOKIE_SECURE: 'true' };
    expect(createMailer(loadConfig(prod))).toBeNull();
    expect(createMailer(loadConfig({ ...prod, OWNER_EMAIL: 'a@example.com' }))).toBeNull();
    const full = { OWNER_EMAIL: 'a@example.com', SMTP_USER: 'a@example.com', SMTP_PASS: 'ab cd' };
    expect(createMailer(loadConfig({ ...prod, ...full }))).toBeTypeOf('function');
    expect(loadConfig({ ...prod, ...full }).SMTP_PASS).toBe('abcd');
  });
  it('prints the email in the terminal on a developer machine', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await createMailer(loadConfig({ ...env, NODE_ENV: 'development' }))!({
      subject: 'S',
      text: 'the link',
    });
    expect(log.mock.calls[0]![0]).toContain('the link');
    log.mockRestore();
  });
});

describe('teacher PIN reset by the owner', () => {
  it('gives a new PIN, stops the old one and signs the teacher out', async () => {
    const owner = await signIn(ctx.app, 'owner', password);
    const teacher = await signIn(ctx.app, '9822012345', '1234', 'teacher');
    const staff = (await all(owner, '/staff')).find(
      (s: { mobile: string }) => s.mobile === '9822012345',
    );
    const r = await owner.post(`/staff/${staff.id}/reset-pin`);
    expect(r.status).toBe(200);
    expect(r.body.pin).toMatch(/^\d{4}$/);
    expect((await teacher.get('/batches')).status).toBe(401);
    if (r.body.pin !== '1234')
      await expect(signIn(ctx.app, '9822012345', '1234', 'teacher')).rejects.toThrow('401');
    const again = await signIn(ctx.app, '9822012345', r.body.pin, 'teacher');
    expect((await again.get('/batches')).status).toBe(200);
    // Other test files sign in with the demo PIN.
    const { hashSecret } = await import('../src/lib/auth');
    for (const [user, secret] of [
      ['9822012345', '1234'],
      ['owner', 'owner123'],
    ] as const)
      await ctx.db.execute(
        sql`update staff_users set password_hash = ${await hashSecret(secret)} where username = ${user}`,
      );
  });
});
