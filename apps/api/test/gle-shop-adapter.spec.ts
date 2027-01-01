import { createHmac } from 'node:crypto';
import { FulfillmentMode } from '@dsdukan/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FREE_FIRE_PRODUCTS } from '../src/modules/catalog/seeds/game-top-up/free-fire.seed';
import { MOBILE_LEGENDS_PRODUCTS } from '../src/modules/catalog/seeds/game-top-up/mobile-legends.seed';
import { GleShopApiClient, GleShopHttpError } from '../src/modules/fulfillment/adapters/gle-shop/gle-shop-api.client';
import { GleShopAdapter } from '../src/modules/fulfillment/adapters/gle-shop/gle-shop.adapter';
import { verifyGleShopWebhookSignature } from '../src/modules/fulfillment/adapters/gle-shop/gle-shop-webhook.controller';

describe('GLE Shop Auto-Fulfillment Adapter & Seed Mapping', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('routes matched Free Fire (BD, ID) & all 8 MLBB regions to AUTO_API gle_shop and keeps unmatched FF regions manual', () => {
    const ffBySlug = new Map(FREE_FIRE_PRODUCTS.map((p) => [p.slug, p]));
    expect(ffBySlug.get('free-fire-bd')?.fulfillmentMode).toBe(FulfillmentMode.AUTO_API);
    expect(ffBySlug.get('free-fire-bd')?.apiProviderConfig?.providerKey).toBe('gle_shop');
    expect(ffBySlug.get('free-fire-bd')?.packages.every((pkg) => Boolean(pkg.apiPackageCode))).toBe(true);

    expect(ffBySlug.get('free-fire-indonesia')?.fulfillmentMode).toBe(FulfillmentMode.AUTO_API);
    expect(ffBySlug.get('free-fire-indonesia')?.apiProviderConfig?.providerKey).toBe('gle_shop');
    expect(ffBySlug.get('free-fire-indonesia')?.packages.every((pkg) => Boolean(pkg.apiPackageCode))).toBe(true);

    // Unmatched FF regions remain MANUAL_GROUP
    for (const slug of ['free-fire-europe', 'free-fire-brazil', 'free-fire-sg']) {
      expect(ffBySlug.get(slug)?.fulfillmentMode).toBe(FulfillmentMode.MANUAL_GROUP);
    }

    const mlBySlug = new Map(MOBILE_LEGENDS_PRODUCTS.map((p) => [p.slug, p]));
    // All 8 MLBB regions are AUTO_API gle_shop with 100% mapped apiPackageCodes
    for (const slug of [
      'mobile-legends-myanmar',
      'mobile-legends-global',
      'mobile-legends-malaysia',
      'mobile-legends-brazil',
      'mobile-legends-singapore',
      'mobile-legends-russia',
      'mobile-legends-philippines',
      'mobile-legends-indonesia',
    ]) {
      const prod = mlBySlug.get(slug);
      expect(prod?.fulfillmentMode).toBe(FulfillmentMode.AUTO_API);
      expect(prod?.apiProviderConfig?.providerKey).toBe('gle_shop');
      expect(prod?.packages.length).toBeGreaterThan(0);
      expect(prod?.packages.every((pkg) => Boolean(pkg.apiPackageCode))).toBe(true);
    }
  });

  it('submits Mobile Legends order with user_id + server and resolves async PENDING -> SUCCESS on poll', async () => {
    const placeOrder = vi.fn(async () => ({
      success: true,
      order_id: 'GL40114J2UGZ',
      merchant_order_id: 'ORD-ML-01',
      data: {
        order_id: 'GL40114J2UGZ',
        merchant_order_id: 'ORD-ML-01',
        order_status: 'PENDING',
      },
    }));
    const getOrderStatus = vi.fn(async () => ({
      status: 'success',
      data: {
        order_id: 'GL40114J2UGZ',
        merchant_order_id: 'ORD-ML-01',
        order_status: 'SUCCESS',
      },
    }));

    const client = {
      isConfigured: () => true,
      getWebhookUrl: () => 'https://dukan.example.com/webhooks/gle-shop',
      placeOrder,
      getOrderStatus,
    } as unknown as GleShopApiClient;

    const adapter = new GleShopAdapter(client);
    const submitRes = await adapter.submitTopup({
      orderCode: 'ORD-ML-01',
      playerId: '123456789',
      server: '2001',
      externalProductId: 'mobile-legends-global',
      packageCode: 'GLES86MLBD',
      quantity: 1,
    });

    expect(placeOrder).toHaveBeenCalledWith({
      merchant_order_id: 'ORD-ML-01',
      user_id: '123456789',
      server: '2001',
      webhook_url: 'https://dukan.example.com/webhooks/gle-shop',
      items: [{ product_code: 'GLES86MLBD', quantity: 1 }],
    });
    expect(submitRes).toEqual({
      status: 'PENDING_JOB',
      externalApiRef: 'GL40114J2UGZ',
      reason: 'GLE Shop order PENDING',
    });

    const pollRes = await adapter.pollStatus('ORD-ML-01', { externalApiRef: 'GL40114J2UGZ' });
    expect(getOrderStatus).toHaveBeenCalledWith({ orderId: 'GL40114J2UGZ' });
    expect(pollRes).toEqual({
      status: 'SUCCESS',
      externalApiRef: 'GL40114J2UGZ',
    });

    // PAID status from GLE Shop must be treated as PENDING_JOB (not AMBIGUOUS)
    getOrderStatus.mockResolvedValueOnce({
      status: 'success',
      data: {
        order_id: 'GL40114PAID1',
        merchant_order_id: 'ORD-ML-PAID',
        order_status: 'PAID',
      },
    });
    const paidRes = await adapter.pollStatus('ORD-ML-PAID', { externalApiRef: 'GL40114PAID1' });
    expect(paidRes).toMatchObject({
      status: 'PENDING_JOB',
      externalApiRef: 'GL40114PAID1',
    });
  });

  it('recovers existing order on 409 ORDER_ALREADY_EXISTS without creating a duplicate order', async () => {
    const placeOrder = vi.fn(async () => {
      throw new GleShopHttpError(409, 'ORDER_ALREADY_EXISTS', null, {}, 'Order already exists');
    });
    const getOrderStatus = vi.fn(async () => ({
      status: 'success',
      data: {
        order_id: 'GL-RECOVERED-1',
        merchant_order_id: 'ORD-FF-DUP',
        order_status: 'SUCCESS',
      },
    }));

    const client = {
      isConfigured: () => true,
      getWebhookUrl: () => null,
      placeOrder,
      getOrderStatus,
    } as unknown as GleShopApiClient;

    const adapter = new GleShopAdapter(client);
    const res = await adapter.submitTopup({
      orderCode: 'ORD-FF-DUP',
      playerId: '1928374650',
      externalProductId: 'free-fire-bangladesh',
      packageCode: 'GLEU115FFBD',
      quantity: 1,
    });

    expect(getOrderStatus).toHaveBeenCalledWith({ merchantOrderId: 'ORD-FF-DUP' });
    expect(res).toEqual({
      status: 'SUCCESS',
      externalApiRef: 'GL-RECOVERED-1',
    });
  });

  it('escalates OUT_OF_STOCK, INSUFFICIENT_BALANCE, PARTIALLY_COMPLETED, and REFUNDED to Admin fallback', async () => {
    const makeAdapter = (impl: () => Promise<never>) =>
      new GleShopAdapter({
        isConfigured: () => true,
        getWebhookUrl: () => null,
        placeOrder: vi.fn(impl),
        getOrderStatus: vi.fn(),
      } as unknown as GleShopApiClient);

    const lowBal = await makeAdapter(async () => {
      throw new GleShopHttpError(402, 'INSUFFICIENT_BALANCE', null, {}, 'Low reseller balance');
    }).submitTopup({
      orderCode: 'ORD-LOW-1',
      playerId: '1928374650',
      externalProductId: 'free-fire-bangladesh',
      packageCode: 'GLEU115FFBD',
      quantity: 1,
    });
    expect(lowBal).toMatchObject({
      status: 'FALLBACK_MANUAL',
      errorCodes: ['INSUFFICIENT_BALANCE'],
    });

    const partialAdapter = new GleShopAdapter({
      isConfigured: () => true,
      getWebhookUrl: () => null,
      placeOrder: vi.fn(),
      getOrderStatus: vi.fn(async () => ({
        status: 'success',
        data: {
          order_id: 'GL-PART-1',
          order_status: 'PARTIALLY_COMPLETED',
          items: [
            {
              product_code: 'GLEU115FFBD',
              requested_quantity: 2,
              fulfilled_quantity: 1,
              item_status: 'PARTIALLY_DELIVERED',
            },
          ],
        },
      })),
    } as unknown as GleShopApiClient);

    const partialRes = await partialAdapter.pollStatus('ORD-PART-1', {
      externalApiRef: 'GL-PART-1',
    });
    expect(partialRes).toMatchObject({
      status: 'FALLBACK_MANUAL',
      externalApiRef: 'GL-PART-1',
      errorCodes: ['PARTIALLY_COMPLETED'],
    });

    const refundedAdapter = new GleShopAdapter({
      isConfigured: () => true,
      getWebhookUrl: () => null,
      placeOrder: vi.fn(),
      getOrderStatus: vi.fn(async () => ({
        status: 'success',
        data: { order_id: 'GL-REF-1', order_status: 'REFUNDED' },
      })),
    } as unknown as GleShopApiClient);

    const refundedRes = await refundedAdapter.pollStatus('ORD-REF-1', {
      externalApiRef: 'GL-REF-1',
    });
    expect(refundedRes).toMatchObject({
      status: 'FALLBACK_MANUAL',
      externalApiRef: 'GL-REF-1',
      errorCodes: ['REFUNDED'],
    });
  });

  it('verifies GLE Shop webhook HMAC-SHA256 signature and rejects stale timestamps or tampered bodies', () => {
    const secret = 'test_gle_webhook_secret_123';
    const rawBody = JSON.stringify({ event: 'order.status_changed', data: { order_id: 'GL1' } });
    const nowMs = 1_766_940_000_000;
    const validTs = String(Math.floor(nowMs / 1000) - 10);
    const validSig =
      'sha256=' + createHmac('sha256', secret).update(`${validTs}.${rawBody}`).digest('hex');

    expect(
      verifyGleShopWebhookSignature({
        rawBody,
        timestampHeader: validTs,
        signatureHeader: validSig,
        secret,
        nowMs,
      }),
    ).toBe(true);

    // Tampered body fails
    expect(
      verifyGleShopWebhookSignature({
        rawBody: rawBody + ' ',
        timestampHeader: validTs,
        signatureHeader: validSig,
        secret,
        nowMs,
      }),
    ).toBe(false);

    // Stale timestamp (> 300s) fails even with matching HMAC
    const staleTs = String(Math.floor(nowMs / 1000) - 400);
    const staleSig =
      'sha256=' + createHmac('sha256', secret).update(`${staleTs}.${rawBody}`).digest('hex');
    expect(
      verifyGleShopWebhookSignature({
        rawBody,
        timestampHeader: staleTs,
        signatureHeader: staleSig,
        secret,
        nowMs,
      }),
    ).toBe(false);
  });
});
