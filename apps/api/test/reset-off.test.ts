import { expect, it } from 'vitest';
import { client, useApp } from './helpers';

const ctx = useApp(null);

it('says clearly that reset by email is not set up', async () => {
  const r = await client(ctx.app).post('/auth/forgot-password', { username: 'owner' });
  expect(r.status).toBe(503);
  expect(r.body.error.message).toMatch(/not set up/);
});
