/** Local only: drops every table so `db:migrate` and `db:seed` start from zero. */
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
if (process.env.NODE_ENV === 'production') throw new Error('Refusing to reset in production.');
const host = new URL(url).hostname;
if (!['localhost', '127.0.0.1', 'db'].includes(host))
  throw new Error(`Refusing to reset a non-local database (${host}).`);

const sql = postgres(url, { max: 1, onnotice: () => {} });
await sql`DROP SCHEMA IF EXISTS public CASCADE`;
await sql`DROP SCHEMA IF EXISTS drizzle CASCADE`;
await sql`DROP SCHEMA IF EXISTS pgboss CASCADE`;
await sql`CREATE SCHEMA public`;
await sql.end();
console.log('Local database emptied.');
