import { buildApp } from './app';
import { loadConfig } from './config';
import { createDb } from './db/client';
import { startJobs } from './jobs';

const config = loadConfig();
const { db, client } = createDb(config.DATABASE_URL, config.DATABASE_POOL_MAX);
const app = await buildApp(config, db);
const boss = config.RUN_JOBS
  ? await startJobs(config.DATABASE_URL, db, (m) => app.log.warn(m))
  : null;

await app.listen({ port: config.PORT, host: config.HOST });

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    app.log.info(`${signal} received, shutting down`);
    await app.close();
    await boss?.stop();
    await client.end({ timeout: 5 });
    process.exit(0);
  });
