import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyError } from 'fastify';
import { sql } from 'drizzle-orm';
import type { Config } from './config';
import type { Db } from './db/client';
import { SESSION, resolveSession, type Actor } from './lib/auth';
import { HttpError } from './lib/errors';
import { createMailer, type Mailer } from './lib/mail';
import { registerRoutes } from './routes';

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor | null;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp(
  config: Config,
  db: Db,
  mailer: Mailer | null = createMailer(config),
) {
  const app = Fastify({
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 1_000_000,
    logger:
      config.NODE_ENV === 'test'
        ? false
        : {
            level: config.NODE_ENV === 'production' ? 'info' : 'debug',
            // Never log credentials or session tokens.
            redact: [
              'req.headers.cookie',
              'req.headers.authorization',
              'res.headers["set-cookie"]',
            ],
            ...(config.NODE_ENV === 'development'
              ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss' } } }
              : {}),
          },
  });

  await app.register(helmet);
  if (config.CORS_ORIGINS.length)
    await app.register(cors, { origin: config.CORS_ORIGINS, credentials: true });
  await app.register(cookie);
  await app.register(rateLimit, { max: 600, timeWindow: '1 minute' });

  app.decorateRequest('actor', null);

  app.setErrorHandler((err: FastifyError | HttpError, req, reply) => {
    if (err instanceof HttpError)
      return reply.status(err.status).send({
        error: {
          code: err.code,
          message: err.message,
          ...(err.fields ? { fields: err.fields } : {}),
        },
      });
    const status = (err as FastifyError).statusCode ?? 500;
    if (status === 429)
      return reply.status(429).send({
        error: { code: 'RATE_LIMITED', message: 'Too many requests. Wait a minute and try again.' },
      });
    if (status < 500)
      return reply
        .status(status)
        .send({ error: { code: 'BAD_REQUEST', message: 'The request was not valid.' } });
    req.log.error(err);
    return reply.status(500).send({
      error: { code: 'INTERNAL', message: 'Something went wrong on our side. Please try again.' },
    });
  });

  app.get('/healthz', async () => {
    await db.execute(sql`select 1`);
    return { ok: true };
  });

  await app.register(
    async (api) => {
      api.addHook('onRequest', async (req) => {
        const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
        const cookieToken = req.cookies[SESSION.cookie];
        // Cookie-authenticated writes must carry a header a plain HTML form cannot set (CSRF).
        if (!bearer && !SAFE_METHODS.has(req.method) && !req.headers['x-requested-with'])
          throw new HttpError(403, 'CSRF', 'Missing X-Requested-With header.');
        const token = bearer ?? cookieToken;
        req.actor = token ? await resolveSession(db, token, req.ip) : null;
      });
      registerRoutes(api, db, {
        cookieSecure: config.COOKIE_SECURE,
        mailer,
        publicUrl: config.PUBLIC_URL,
      });
      api.setNotFoundHandler((_req, reply) =>
        reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'No such API endpoint.' } }),
      );
    },
    { prefix: '/api/v1' },
  );

  return app;
}
