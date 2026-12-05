import { getConnectionToken } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApiApp, TestApiContext } from './helpers/mongo-test-env';

describe('Health & Replica Set ACID Transaction Probe', () => {
  let ctx: TestApiContext;

  beforeAll(async () => {
    ctx = await createTestApiApp();
  });

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  it('returns 200 with active rs0 replica set and redis status on GET /api/v1/health', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'ok',
      mongoReplicaSet: 'rs0',
      redis: 'ok',
      customerBot: { configured: false, initialized: false },
      orderBots: { total: 0, active: 0, webhookError: 0 },
      worker: { status: 'unknown', lastSeenAt: null },
    });
  });

  it('commits and rolls back multi-document operations inside Mongoose session.withTransaction', async () => {
    const conn = ctx.app.get<Connection>(getConnectionToken());
    const col = conn.collection('tx_probe');

    const s1 = await conn.startSession();
    try {
      await s1.withTransaction(async () => {
        await col.insertOne({ key: 'committed-1' }, { session: s1 });
        await col.insertOne({ key: 'committed-2' }, { session: s1 });
      });
    } finally {
      await s1.endSession();
    }
    expect(await col.countDocuments({ key: /^committed-/ })).toBe(2);

    const s2 = await conn.startSession();
    try {
      await expect(
        s2.withTransaction(async () => {
          await col.insertOne({ key: 'rolled-back-1' }, { session: s2 });
          throw new Error('force abort');
        }),
      ).rejects.toThrow('force abort');
    } finally {
      await s2.endSession();
    }
    expect(await col.countDocuments({ key: 'rolled-back-1' })).toBe(0);
  });
});
