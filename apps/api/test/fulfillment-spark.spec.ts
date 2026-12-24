import { FulfillmentMode, OrderStatus } from '@dsdukan/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  FulfillmentService,
  SPARK_INFLIGHT_STUCK_MS,
} from '../src/modules/fulfillment/fulfillment.service';
import { TopupSubmitResult } from '../src/modules/fulfillment/adapters/topup-adapter.interface';

function createHarness(options: {
  orderOverrides?: Record<string, unknown>;
  submitResult?: TopupSubmitResult;
  pollResult?: TopupSubmitResult;
  staleCandidates?: Array<Record<string, unknown>>;
}) {
  const order = {
    id: '65f000000000000000000001',
    orderCode: 'ORD-SPARK1',
    status: OrderStatus.PROCESSING_API,
    fulfillmentMode: FulfillmentMode.AUTO_API,
    productId: 'prod-1',
    packageId: 'pkg-1',
    quantity: 1,
    customerInputsPlain: { player_id: '5123456789' },
    customerInputsEncrypted: null,
    externalApiRef: undefined as string | undefined,
    fulfillmentMeta: null as Record<string, unknown> | null,
    createdAt: new Date(),
    ...(options.orderOverrides ?? {}),
  };

  const orderModel = {
    findById: vi.fn(() => ({ exec: vi.fn(async () => order) })),
    find: vi.fn(() => ({
      limit: vi.fn(() => ({
        exec: vi.fn(async () => options.staleCandidates ?? []),
      })),
    })),
    updateMany: vi.fn(() => ({ exec: vi.fn(async () => ({ modifiedCount: 0 })) })),
  };

  const productModel = {
    findById: vi.fn(() => ({
      exec: vi.fn(async () => ({
        id: 'prod-1',
        autoRefundOnApiReject: true,
        apiProviderConfig: {
          providerKey: 'spark_pubg',
          externalProductId: 'pubg_global_uc',
          region: 'Global',
          supportsNicknameCheck: true,
        },
      })),
    })),
  };

  const packageModel = {
    findById: vi.fn(() => ({
      exec: vi.fn(async () => ({
        id: 'pkg-1',
        name: '1045 UC',
        apiPackageCode: 'PUBG_1045',
      })),
    })),
  };

  const ordersService = {
    completeOrderAtomically: vi.fn(async () => undefined),
    escalateApiOrderToAdmin: vi.fn(async () => undefined),
    recordApiJobStarted: vi.fn(async (_id: string, ref: string, meta: Record<string, unknown>) => {
      order.externalApiRef = ref;
      order.fulfillmentMeta = meta;
      return true;
    }),
    autoRefundApiOrder: vi.fn(async () => undefined),
    markApiOrderFailed: vi.fn(async () => undefined),
  };

  const providerRegistry = {
    checkNickname: vi.fn(),
    submitTopup: vi.fn(async () => options.submitResult ?? { status: 'FALLBACK_MANUAL', reason: 'test' }),
    pollStatus: vi.fn(async () => options.pollResult ?? { status: 'PENDING_JOB', externalApiRef: 'job-1' }),
  };

  const queue = {
    enqueueApiDispatch: vi.fn(async () => undefined),
    enqueueApiStatusPoll: vi.fn(async () => undefined),
  };

  const aesGcmService = { decrypt: vi.fn((v: string) => v) };

  const heldLocks = new Map<string, string>();
  const redis = {
    set: vi.fn(async (key: string, token: string) => {
      if (heldLocks.has(key)) return null;
      heldLocks.set(key, token);
      return 'OK';
    }),
    eval: vi.fn(async (_lua: string, _numKeys: number, key: string, token: string) => {
      if (heldLocks.get(key) === token) {
        heldLocks.delete(key);
        return 1;
      }
      return 0;
    }),
  };

  const service = new FulfillmentService(
    orderModel as never,
    productModel as never,
    packageModel as never,
    ordersService as never,
    providerRegistry as never,
    queue as never,
    aesGcmService as never,
    redis as never,
  );

  return { service, order, ordersService, providerRegistry, queue, redis };
}

describe('FulfillmentService (Spark orchestration, idempotency & Admin fallback)', () => {
  it('prevents duplicate concurrent redemption via Redis order-level lock', async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const harness = createHarness({
      submitResult: {
        status: 'PENDING_JOB',
        externalApiRef: 'job-lock-1',
        meta: { sparkJobId: 'job-lock-1', targetUc: 1045, expectedCodes: 3 },
      },
    });
    harness.providerRegistry.submitTopup.mockImplementationOnce(async () => {
      await gate;
      return {
        status: 'PENDING_JOB',
        externalApiRef: 'job-lock-1',
        meta: { sparkJobId: 'job-lock-1', targetUc: 1045, expectedCodes: 3 },
      };
    });

    const p1 = harness.service.processApiOrder(harness.order.id);
    const p2 = harness.service.processApiOrder(harness.order.id);
    releaseFirst();
    await Promise.all([p1, p2]);

    expect(harness.providerRegistry.submitTopup).toHaveBeenCalledTimes(1);
    expect(harness.ordersService.recordApiJobStarted).toHaveBeenCalledTimes(1);
    expect(harness.queue.enqueueApiStatusPoll).toHaveBeenCalledWith(harness.order.id, 1, 1000);
  });

  it('never re-submits stock-redeem if externalApiRef is already persisted on Order', async () => {
    const harness = createHarness({
      orderOverrides: {
        externalApiRef: 'job-already-submitted',
        fulfillmentMeta: {
          sparkJobId: 'job-already-submitted',
          targetUc: 1045,
          expectedCodes: 3,
          apiJobStartedAt: new Date().toISOString(),
        },
      },
      pollResult: {
        status: 'SUCCESS',
        externalApiRef: 'job-already-submitted',
        midasbuyOrderNumbers: ['MB-1'],
        characName: 'Ace',
        creditedUc: 1045,
      },
    });

    await harness.service.processApiOrder(harness.order.id);

    expect(harness.providerRegistry.submitTopup).not.toHaveBeenCalled();
    expect(harness.providerRegistry.pollStatus).toHaveBeenCalledTimes(1);
    expect(harness.ordersService.completeOrderAtomically).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: harness.order.id,
        externalApiRef: 'job-already-submitted',
      }),
    );
  });

  it('does NOT mark delivered on PARTIAL_MANUAL; escalates credited vs remaining UC to Admin Panel', async () => {
    const harness = createHarness({
      orderOverrides: {
        externalApiRef: 'job-partial-1',
        fulfillmentMeta: { sparkJobId: 'job-partial-1', targetUc: 1045, expectedCodes: 3 },
      },
      pollResult: {
        status: 'PARTIAL_MANUAL',
        externalApiRef: 'job-partial-1',
        targetUc: 1045,
        creditedUc: 660,
        remainingUc: 385,
        midasbuyOrderNumbers: ['MB-660'],
        characName: 'PartialUser',
        errorCodes: ['CODE_EXPIRED'],
        reason: 'Partial Spark UC credit (660/1045 UC credited, 385 UC remaining): CODE_EXPIRED',
      },
    });

    await harness.service.pollApiOrder(harness.order.id, 1);

    expect(harness.ordersService.completeOrderAtomically).not.toHaveBeenCalled();
    expect(harness.ordersService.escalateApiOrderToAdmin).toHaveBeenCalledWith(
      harness.order.id,
      expect.objectContaining({
        externalApiRef: 'job-partial-1',
        fulfillmentMeta: expect.objectContaining({
          targetUc: 1045,
          creditedUc: 660,
          remainingUc: 385,
          midasbuyOrderNumbers: ['MB-660'],
          characName: 'PartialUser',
        }),
      }),
    );
  });

  it('escalates FALLBACK_MANUAL (out-of-stock / low quota) to Admin Panel only', async () => {
    const harness = createHarness({
      submitResult: {
        status: 'FALLBACK_MANUAL',
        reason: 'Spark stock insufficient: 325 UC (need 1, have 0)',
      },
    });

    await harness.service.processApiOrder(harness.order.id);

    expect(harness.ordersService.escalateApiOrderToAdmin).toHaveBeenCalledWith(
      harness.order.id,
      expect.objectContaining({
        reason: 'Spark stock insufficient: 325 UC (need 1, have 0)',
      }),
    );
    expect(harness.ordersService.completeOrderAtomically).not.toHaveBeenCalled();
  });

  it('reconciler waits at least 4 minutes before treating an in-flight Spark job as stuck', async () => {
    const now = new Date('2026-12-24T12:10:00.000Z');
    const youngJob = {
      id: 'ord-young',
      externalApiRef: 'job-young',
      createdAt: new Date(now.getTime() - SPARK_INFLIGHT_STUCK_MS - 10_000),
      fulfillmentMeta: {
        // Started only 2 minutes ago -> must NOT be treated as stuck yet
        apiJobStartedAt: new Date(now.getTime() - 2 * 60 * 1000).toISOString(),
      },
    };
    const oldJob = {
      id: 'ord-old',
      externalApiRef: 'job-old',
      createdAt: new Date(now.getTime() - 6 * 60 * 1000),
      fulfillmentMeta: {
        // Started 5 minutes ago -> eligible for reconciliation
        apiJobStartedAt: new Date(now.getTime() - 5 * 60 * 1000).toISOString(),
      },
    };

    const harness = createHarness({ staleCandidates: [youngJob, oldJob] });
    const count = await harness.service.reconcileStuckApiOrders(now);

    expect(count).toBe(1);
    expect(harness.queue.enqueueApiStatusPoll).toHaveBeenCalledTimes(1);
    expect(harness.queue.enqueueApiStatusPoll).toHaveBeenCalledWith(
      'ord-old',
      11,
      0,
      expect.stringContaining('reconcile-'),
    );
  });
});
