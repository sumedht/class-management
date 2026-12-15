import { afterAll, beforeAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { createDb } from '../src/db/client';

process.loadEnvFile?.('.env');

/** Starts the app against the test database for one test file. */
export function useApp() {
  const ctx = {} as { app: FastifyInstance; db: ReturnType<typeof createDb>['db'] };
  let close: () => Promise<void>;
  beforeAll(async () => {
    const config = loadConfig({
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL,
    });
    const { db, client } = createDb(config.DATABASE_URL, 4);
    ctx.db = db;
    ctx.app = await buildApp(config, db);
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
    call,
  };
}
