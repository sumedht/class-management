/** Rebuilds the test database from zero (migrations + demo seed) before the tests run. */
import postgres from 'postgres';
import { runMigrations } from '../src/db/migrate';
import { createDb } from '../src/db/client';
import { seed } from '../src/db/seed';

export default async function setup() {
  process.loadEnvFile?.('.env');
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see .env.example)');
  if (!/_test\b/.test(new URL(url).pathname))
    throw new Error('TEST_DATABASE_URL must name a *_test database.');
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql`DROP SCHEMA IF EXISTS public CASCADE`;
  await sql`DROP SCHEMA IF EXISTS drizzle CASCADE`;
  await sql`CREATE SCHEMA public`;
  await sql.end();
  await runMigrations(url);
  const { db, client } = createDb(url, 2);
  await seed(db);
  await client.end();
}
