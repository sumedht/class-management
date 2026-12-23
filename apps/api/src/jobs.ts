/**
 * Background jobs (pg-boss) running in the same process as the API. Queues and schedules
 * live in the `pgboss` schema of the same database, so there is nothing else to host.
 */
import { PgBoss } from 'pg-boss';
import { and, isNotNull, lt, or, sql } from 'drizzle-orm';
import { schema, type Db } from './db/client';

export async function startJobs(url: string, db: Db, log: (msg: string) => void) {
  const boss = new PgBoss({ connectionString: url, max: 2 });
  boss.on('error', (e) => log(`jobs error: ${e.message}`));
  await boss.start();

  // Nightly: delete sessions that expired or were revoked more than 30 days ago.
  await boss.createQueue('purge-sessions');
  await boss.schedule('purge-sessions', '30 2 * * *', null, { tz: 'Asia/Kolkata' });
  await boss.work('purge-sessions', async () => {
    const cutoff = sql`now() - interval '30 days'`;
    await db
      .delete(schema.sessions)
      .where(
        or(
          lt(schema.sessions.expiresAt, cutoff),
          lt(schema.sessions.idleExpiresAt, cutoff),
          and(isNotNull(schema.sessions.revokedAt), lt(schema.sessions.revokedAt, cutoff)),
        ),
      );
    await db.delete(schema.passwordResets).where(lt(schema.passwordResets.expiresAt, cutoff));
  });

  return boss;
}
