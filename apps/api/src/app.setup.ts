import { Readable } from 'node:stream';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import { RequestMethod } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import Redis from 'ioredis';
import { Logger } from 'nestjs-pino';
import { REDIS_CLIENT } from './common/redis/redis.module';

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Applies shared Fastify plugins, security headers, tiered rate limiting, route prefixes, and Pino logger. */
export async function configureApiApp(app: NestFastifyApplication): Promise<void> {
  app.useLogger(app.get(Logger));
  await app.register(fastifyCookie);
  await app.register(fastifyHelmet, {
    contentSecurityPolicy: false,
  });

  // Preserve exact raw JSON body for HMAC-SHA256 verification on /webhooks/gle-shop
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('preParsing', async (request, _reply, payload) => {
      if (!request.url.startsWith('/webhooks/gle-shop')) {
        return payload;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of payload) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer));
      }
      const rawBuffer = Buffer.concat(chunks);
      (request as unknown as { rawBody?: string }).rawBody = rawBuffer.toString('utf8');
      return Readable.from(rawBuffer);
    });

  const enableRateLimit =
    process.env.NODE_ENV !== 'test' || process.env.ENABLE_RATE_LIMIT_IN_TEST === 'true';

  if (enableRateLimit) {
    const defaultMax = parsePositiveInt(process.env.RATE_LIMIT_MAX, 120);
    const authMax = parsePositiveInt(process.env.AUTH_RATE_LIMIT_MAX, 20);
    const webhookMax = parsePositiveInt(process.env.WEBHOOK_RATE_LIMIT_MAX, 600);
    const timeWindow = parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60_000);

    let redisClient: Redis | undefined;
    if (process.env.NODE_ENV !== 'test') {
      try {
        redisClient = app.get<Redis>(REDIS_CLIENT, { strict: false });
      } catch {
        redisClient = undefined;
      }
    }

    await app.register(fastifyRateLimit, {
      global: true,
      timeWindow,
      ...(redisClient ? { redis: redisClient } : {}),
      allowList: (req) => req.url.startsWith('/api/v1/health'),
      max: (req) => {
        if (req.url.startsWith('/webhooks/')) return webhookMax;
        if (req.url.startsWith('/api/v1/auth/')) return authMax;
        return defaultMax;
      },
      keyGenerator: (req) => {
        const tier = req.url.startsWith('/webhooks/')
          ? 'webhook'
          : req.url.startsWith('/api/v1/auth/')
            ? 'auth'
            : 'api';
        return `${tier}:${req.ip}`;
      },
    });
  }

  app.setGlobalPrefix('api/v1', {
    exclude: [{ path: 'webhooks/*path', method: RequestMethod.ALL }],
  });
}
