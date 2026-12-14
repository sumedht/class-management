/** Applies every pending SQL migration in ./drizzle. Safe to run on every deploy. */
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { fileURLToPath } from 'node:url';
import { createDb } from './client';

export async function runMigrations(url: string) {
  const { db, client } = createDb(url, 1);
  try {
    await migrate(db, {
      migrationsFolder: fileURLToPath(
        new URL(
          import.meta.url.includes('/dist/') ? '../drizzle' : '../../drizzle',
          import.meta.url,
        ),
      ),
    });
  } finally {
    await client.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  await runMigrations(url);
  console.log('Migrations applied.');
}
