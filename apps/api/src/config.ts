import { z } from 'zod';

/** Every setting comes from environment variables and is checked at startup. */
const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().url('DATABASE_URL must be a postgres:// URL'),
  /** Max open connections from this process. Keep low on Supabase's free tier. */
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
  COOKIE_SECURE: bool,
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  TRUST_PROXY: bool,
  /** Run the background job worker (pg-boss) in this process. */
  RUN_JOBS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const r = schema.safeParse(env);
  if (!r.success) {
    const lines = r.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration. Check your environment variables:\n${lines}`);
  }
  if (r.data.NODE_ENV === 'production' && !r.data.COOKIE_SECURE)
    throw new Error('COOKIE_SECURE must be true in production (the site must use HTTPS).');
  return r.data;
}
