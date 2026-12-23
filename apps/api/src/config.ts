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
  /** Address people open, e.g. https://admin.example.com. Used in the password reset email. */
  PUBLIC_URL: z
    .string()
    .url('PUBLIC_URL must be a full address such as https://admin.example.com')
    .default('http://localhost:5173')
    .transform((v) => v.replace(/\/+$/, '')),
  /** Mailbox that receives the owner's password reset links. Empty: the feature is off. */
  OWNER_EMAIL: z.union([z.literal(''), z.string().email()]).default(''),
  SMTP_HOST: z.string().default('smtp.gmail.com'),
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  SMTP_USER: z.string().default(''),
  /** For Gmail: an app password. Google shows it with spaces, which are removed here. */
  SMTP_PASS: z
    .string()
    .default('')
    .transform((v) => v.replace(/\s/g, '')),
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
