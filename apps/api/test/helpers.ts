import { afterAll, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';
import type { Mailer } from '../src/lib/mail';
import { today } from '../src/lib/dates';

process.loadEnvFile?.('.env');

/** Starts the app against the test database for one test file. */
export function useApp(mailer: Mailer | null = null) {
  const ctx = {} as { app: FastifyInstance; db: ReturnType<typeof createDb>['db'] };
  let close: () => Promise<void>;
  beforeAll(async () => {
    const config = loadConfig({
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL,
    });
    const { db, client } = createDb(config.DATABASE_URL, 8);
    ctx.db = db;
    ctx.app = await buildApp(config, db, mailer);
    close = async () => {
      await ctx.app.close();
      await client.end();
    };
  });
  afterAll(() => close());
  return ctx;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A signed-in client: keeps the session cookie like a browser does. */
export async function signIn(
  app: FastifyInstance,
  username: string,
  password: string,
  as = 'owner',
) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: { 'x-requested-with': 'test' },
    payload: { username, password, keepSignedIn: true, as },
  });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === 'kc_session')!;
  return client(app, `kc_session=${cookie.value}`);
}

export function client(app: FastifyInstance, cookie?: string) {
  const call = async (
    method: Method,
    url: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const res = await app.inject({
      method,
      url: '/api/v1' + url,
      headers: { 'x-requested-with': 'test', ...(cookie ? { cookie } : {}), ...headers },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
    return { status: res.statusCode, body: res.body ? res.json() : null, raw: res };
  };
  return {
    get: (url: string) => call('GET', url),
    post: (url: string, body: unknown = {}, headers?: Record<string, string>) =>
      call('POST', url, body, headers),
    put: (url: string, body: unknown) => call('PUT', url, body),
    patch: (url: string, body: unknown) => call('PATCH', url, body),
    del: (url: string) => call('DELETE', url),
    call,
  };
}

/** Every record of a paged list, read page by page as the screens do. */
export async function all(c: Client, url: string) {
  const items = [];
  for (let page = 1; ; page++) {
    const r = await c.get(`${url}${url.includes('?') ? '&' : '?'}page=${page}`);
    if (r.status !== 200) throw new Error(r.raw.body);
    items.push(...r.body.items);
    if (page * r.body.pageSize >= r.body.total) return items;
  }
}

export type Client = Awaited<ReturnType<typeof signIn>>;

let n = 0;
const next = () => `${Date.now().toString(36).slice(-5)}${(n++).toString(36)}`.toUpperCase();

export async function newBatch(owner: Client, over: Record<string, unknown> = {}) {
  const id = next();
  const r = await owner.post('/batches', {
    name: `Batch ${id}`,
    course: 'JEE',
    academicYear: '2026-27',
    rollPrefix: `T${id}`,
    ...over,
  });
  if (r.status !== 200) throw new Error(r.raw.body);
  return r.body as { id: string; name: string; rollPrefix: string };
}

export async function newStudent(
  owner: Client,
  batchId: string,
  over: Record<string, unknown> = {},
) {
  const id = next();
  const r = await owner.post('/students', {
    // Names have letters only, so the counter becomes letters.
    firstName: 'Student',
    surname: id.replace(/\d/g, (d) => 'ghijklmnop'[Number(d)]!),
    batchId,
    rollNo: `R-${id}`,
    guardianFirstName: 'Some',
    guardianSurname: 'Parent',
    parentPhone: `9${String(Date.now() + n).slice(-9)}`,
    totalFee: 30000,
    whatsappConsent: false,
    ...over,
  });
  if (r.status !== 200) throw new Error(r.raw.body);
  return r.body as {
    id: string;
    name: string;
    surname: string;
    rollNo: string;
    parentPhone: string;
  };
}

export const payment = (amount: unknown, over: Record<string, unknown> = {}) => ({
  amount,
  mode: 'Cash',
  date: today(),
  reference: '',
  ...over,
});
