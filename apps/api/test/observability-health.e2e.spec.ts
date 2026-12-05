import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REDIS_CLIENT } from '../src/common/redis/redis.module';
import { InMemoryNotificationTransport } from '../src/modules/notifications/notifications.service';
import { NOTIFICATION_TRANSPORT } from '../src/modules/notifications/notifications.types';
import { OpsAlertsService } from '../src/modules/observability/ops-alerts.service';
import { WORKER_HEARTBEAT_KEY } from '../src/modules/observability/observability.types';
import { scrubSensitiveEventData } from '../src/modules/observability/sentry.service';
import { WorkerHeartbeatService } from '../src/modules/observability/worker-heartbeat.service';
import { SettingsService } from '../src/modules/settings/settings.service';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';
import type Redis from 'ioredis';

describe('Phase 5 Observability, Rate Limiting & Health (e2e)', () => {
  let ctx: TestApiContext;
  const savedEnv = {
    ENABLE_RATE_LIMIT_IN_TEST: process.env.ENABLE_RATE_LIMIT_IN_TEST,
    RATE_LIMIT_MAX: process.env.RATE_LIMIT_MAX,
    AUTH_RATE_LIMIT_MAX: process.env.AUTH_RATE_LIMIT_MAX,
    WEBHOOK_RATE_LIMIT_MAX: process.env.WEBHOOK_RATE_LIMIT_MAX,
    RATE_LIMIT_WINDOW_MS: process.env.RATE_LIMIT_WINDOW_MS,
  };

  beforeAll(async () => {
    process.env.ENABLE_RATE_LIMIT_IN_TEST = 'true';
    process.env.RATE_LIMIT_MAX = '3';
    process.env.AUTH_RATE_LIMIT_MAX = '2';
    process.env.WEBHOOK_RATE_LIMIT_MAX = '10';
    process.env.RATE_LIMIT_WINDOW_MS = '60000';
    ctx = await createTestApiApp();
  });

  afterAll(async () => {
    await ctx?.close();
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  it('applies helmet headers, exempts /health, and enforces separate API/auth/webhook rate limits', async () => {
    // Health endpoint is exempt from rate limits and returns helmet headers
    for (let i = 0; i < 6; i += 1) {
      const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/health' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['x-dns-prefetch-control']).toBe('off');
    }

    // Normal API bucket hits 429 after RATE_LIMIT_MAX (3)
    const apiStatuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/reports/overview' });
      apiStatuses.push(res.statusCode);
    }
    expect(apiStatuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(apiStatuses[3]).toBe(429);

    // Webhook bucket has independent higher limit (10) and is NOT blocked by API exhaustion
    for (let i = 0; i < 5; i += 1) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/webhooks/telegram/customer',
        payload: { update_id: i + 1 },
      });
      expect(res.statusCode).not.toBe(429);
    }
  });

  it('scrubs cookies, authorization headers, webhook secrets, passwords, and Telegram bot tokens', () => {
    const scrubbed = scrubSensitiveEventData({
      request: {
        url: 'https://api.telegram.org/bot123456789:AAH_super_secret_token_here/sendMessage',
        headers: {
          cookie: 'access_token=abc',
          authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
          'x-telegram-bot-api-secret-token': 'webhook-secret-999',
          'user-agent': 'vitest',
        },
      },
      extra: {
        passwordHash: 'argon2id-secret',
        binanceApiSecret: 'bin-secret',
        safeField: 'hello',
      },
    });

    expect(scrubbed.request.url).toBe('https://api.telegram.org/bot[REDACTED]/sendMessage');
    expect(scrubbed.request.headers.cookie).toBe('[REDACTED]');
    expect(scrubbed.request.headers.authorization).toBe('[REDACTED]');
    expect(scrubbed.request.headers['x-telegram-bot-api-secret-token']).toBe('[REDACTED]');
    expect(scrubbed.request.headers['user-agent']).toBe('vitest');
    expect(scrubbed.extra.passwordHash).toBe('[REDACTED]');
    expect(scrubbed.extra.binanceApiSecret).toBe('[REDACTED]');
    expect(scrubbed.extra.safeField).toBe('hello');
  });

  it('throttles duplicate OpsAlertsService alerts in Redis and reports worker heartbeat in /health', async () => {
    const settings = ctx.app.get(SettingsService);
    const opsAlerts = ctx.app.get(OpsAlertsService);
    const transport = ctx.app.get<InMemoryNotificationTransport>(NOTIFICATION_TRANSPORT);
    const heartbeat = ctx.app.get(WorkerHeartbeatService);
    const redis = ctx.app.get<Redis>(REDIS_CLIENT);

    transport.clear();
    await settings.updateSettings(
      { opsAlertChatId: '-100777888' },
      { staffId: 'obs-test', staffEmail: 'obs@dsdukan.local' },
    );

    const first = await opsAlerts.sendAlert({
      dedupKey: 'bep20-rpc-down',
      title: 'BSC RPC Down',
      detail: 'Primary RPC timeout <script>',
      severity: 'critical',
      cooldownSeconds: 120,
    });
    expect(first).toEqual({ sent: true });

    const second = await opsAlerts.sendAlert({
      dedupKey: 'bep20-rpc-down',
      title: 'BSC RPC Down',
      detail: 'Duplicate',
      severity: 'critical',
      cooldownSeconds: 120,
    });
    expect(second).toEqual({ sent: false, reason: 'throttled' });

    const jobs = transport.getJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.chatId).toBe('-100777888');
    expect(jobs[0]?.html).toContain('<b>[CRITICAL] BSC RPC Down</b>');
    expect(jobs[0]?.html).toContain('&lt;script&gt;');

    // Health starts with unknown worker heartbeat
    const initialHealth = (await ctx.app.inject({ method: 'GET', url: '/api/v1/health' })).json() as {
      customerBot: { configured: boolean; initialized: boolean };
      worker: { status: string; lastSeenAt: string | null };
    };
    expect(initialHealth.worker.status).toBe('unknown');
    expect(typeof initialHealth.customerBot.configured).toBe('boolean');

    // Fresh heartbeat -> ok
    await heartbeat.publishHeartbeat();
    const okHealth = (await ctx.app.inject({ method: 'GET', url: '/api/v1/health' })).json() as {
      worker: { status: string; lastSeenAt: string | null };
    };
    expect(okHealth.worker.status).toBe('ok');
    expect(okHealth.worker.lastSeenAt).toBeTruthy();

    // Expired timestamp -> stale
    await redis.set(
      WORKER_HEARTBEAT_KEY,
      JSON.stringify({ timestamp: new Date(Date.now() - 120_000).toISOString(), hostname: 'test' }),
    );
    const staleHealth = (await ctx.app.inject({ method: 'GET', url: '/api/v1/health' })).json() as {
      worker: { status: string; lastSeenAt: string | null };
    };
    expect(staleHealth.worker.status).toBe('stale');
  });
});
