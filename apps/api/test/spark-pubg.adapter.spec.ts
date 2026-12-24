import { describe, expect, it, vi } from 'vitest';
import { PubgMockAdapter } from '../src/modules/fulfillment/adapters/pubg-mock.adapter';
import {
  SparkApiClient,
  SparkHttpError,
} from '../src/modules/fulfillment/adapters/spark/spark-api.client';
import { SparkPubgAdapter } from '../src/modules/fulfillment/adapters/spark/spark-pubg.adapter';
import { TopupProviderRegistryService } from '../src/modules/fulfillment/adapters/topup-provider-registry.service';

function createMockSparkClient(overrides: Partial<SparkApiClient> = {}): SparkApiClient {
  return {
    isConfigured: vi.fn(() => true),
    getBaseUrl: vi.fn(() => 'https://spark.test'),
    getMe: vi.fn(),
    getQuota: vi.fn(async () => ({ total_requests_left_approx: 20 })),
    getStockSummary: vi.fn(async () => ({
      by_denomination_uc: { '60': 10, '325': 10, '660': 10, '1800': 5 },
    })),
    lookupPlayer: vi.fn(async () => ({ player_name: 'PUBG_KING', openid: 'oid-1' })),
    submitStockRedeem: vi.fn(async () => ({ job_id: 'spark-job-1', status: 'pending' })),
    getJob: vi.fn(),
    listRecentJobs: vi.fn(async () => []),
    ...overrides,
  } as unknown as SparkApiClient;
}

describe('SparkPubgAdapter', () => {
  describe('checkNickname error classification', () => {
    it('returns FOUND on HTTP 200 with player_name', async () => {
      const adapter = new SparkPubgAdapter(createMockSparkClient());
      const res = await adapter.checkNickname({
        orderCode: 'nickname-check',
        playerId: '5123456789',
        externalProductId: 'pubg_global_uc',
        packageCode: null,
      });
      expect(res).toEqual({ status: 'FOUND', nickname: 'PUBG_KING' });
    });

    it.each([
      [404, 'PLAYER_NOT_FOUND'],
      [403, 'PLAYER_BANNED'],
      [400, 'INVALID_PLAYER_ID'],
    ])('rejects UID on HTTP %i %s', async (status, detailError) => {
      const client = createMockSparkClient({
        lookupPlayer: vi.fn(async () => {
          throw new SparkHttpError(status, detailError, detailError, '');
        }),
      });
      const adapter = new SparkPubgAdapter(client);
      const res = await adapter.checkNickname({
        orderCode: 'nickname-check',
        playerId: '5123456789',
        externalProductId: 'pubg_global_uc',
        packageCode: null,
      });
      expect(res.status).toBe('NOT_FOUND');
    });

    it.each([
      [502, 'LOOKUP_FAILED'],
      [503, 'SERVICE_UNAVAILABLE'],
      [429, 'QUOTA_EXCEEDED'],
    ])('returns UNAVAILABLE (allows checkout) on transient HTTP %i %s', async (status, detailError) => {
      const client = createMockSparkClient({
        lookupPlayer: vi.fn(async () => {
          throw new SparkHttpError(status, detailError, detailError, '');
        }),
      });
      const adapter = new SparkPubgAdapter(client);
      const res = await adapter.checkNickname({
        orderCode: 'nickname-check',
        playerId: '5123456789',
        externalProductId: 'pubg_global_uc',
        packageCode: null,
      });
      expect(res.status).toBe('UNAVAILABLE');
    });

    it('returns UNAVAILABLE on network timeout instead of rejecting customer UID', async () => {
      const client = createMockSparkClient({
        lookupPlayer: vi.fn(async () => {
          throw new Error('The operation was aborted');
        }),
      });
      const adapter = new SparkPubgAdapter(client);
      const res = await adapter.checkNickname({
        orderCode: 'nickname-check',
        playerId: '5123456789',
        externalProductId: 'pubg_global_uc',
        packageCode: null,
      });
      expect(res.status).toBe('UNAVAILABLE');
    });
  });

  describe('submitTopup pre-check stock & quota + single-job combo submit', () => {
    it('submits combo 1045 UC in a single stock-redeem job when stock & quota pass', async () => {
      const client = createMockSparkClient();
      const adapter = new SparkPubgAdapter(client);

      const res = await adapter.submitTopup({
        orderCode: 'ORD-1045',
        playerId: '5123456789',
        externalProductId: 'pubg_global_uc',
        packageCode: 'PUBG_1045',
        packageName: '1045 UC',
        quantity: 1,
      });

      expect(client.getStockSummary).toHaveBeenCalledTimes(1);
      expect(client.getQuota).toHaveBeenCalledTimes(1);
      expect(client.submitStockRedeem).toHaveBeenCalledWith('5123456789', {
        '660': 1,
        '325': 1,
        '60': 1,
      });
      expect(res).toEqual({
        status: 'PENDING_JOB',
        externalApiRef: 'spark-job-1',
        meta: {
          sparkJobId: 'spark-job-1',
          sparkPicks: { '660': 1, '325': 1, '60': 1 },
          targetUc: 1045,
          expectedCodes: 3,
        },
      });
    });

    it('skips Spark and returns FALLBACK_MANUAL when any combo denomination is out of stock', async () => {
      const client = createMockSparkClient({
        getStockSummary: vi.fn(async () => ({
          by_denomination_uc: { '660': 5, '325': 0, '60': 10 },
        })),
      });
      const adapter = new SparkPubgAdapter(client);

      const res = await adapter.submitTopup({
        orderCode: 'ORD-OOS',
        playerId: '5123456789',
        externalProductId: 'pubg_global_uc',
        packageCode: 'PUBG_1045',
        quantity: 1,
      });

      expect(client.submitStockRedeem).not.toHaveBeenCalled();
      expect(res.status).toBe('FALLBACK_MANUAL');
      if (res.status === 'FALLBACK_MANUAL') {
        expect(res.reason).toContain('325 UC');
      }
    });

    it('skips Spark and returns FALLBACK_MANUAL when quota is lower than totalCodes', async () => {
      const client = createMockSparkClient({
        getQuota: vi.fn(async () => ({ total_requests_left_approx: 2 })),
      });
      const adapter = new SparkPubgAdapter(client);

      const res = await adapter.submitTopup({
        orderCode: 'ORD-QUOTA',
        playerId: '5123456789',
        externalProductId: 'pubg_global_uc',
        packageCode: 'PUBG_1045', // needs 3 codes
        quantity: 1,
      });

      expect(client.submitStockRedeem).not.toHaveBeenCalled();
      expect(res.status).toBe('FALLBACK_MANUAL');
      if (res.status === 'FALLBACK_MANUAL') {
        expect(res.reason).toContain('quota insufficient');
      }
    });
  });

  describe('pollStatus outcomes', () => {
    it('returns SUCCESS with Midasbuy order numbers and characName on full success', async () => {
      const client = createMockSparkClient({
        getJob: vi.fn(async () => ({
          job_id: 'job-ok',
          status: 'done',
          result: {
            results: [
              {
                success: true,
                denomination: 600,
                order_details: {
                  price: 600,
                  rewards: 'UC* 60',
                  order_number: 'MB-100',
                  charac_name: 'ProGamer',
                },
              },
              {
                success: true,
                denomination: 60,
                order_details: {
                  price: 60,
                  rewards: '',
                  order_number: 'MB-101',
                  charac_name: 'ProGamer',
                },
              },
            ],
          },
        })),
      });
      const adapter = new SparkPubgAdapter(client);

      const res = await adapter.pollStatus('ORD-720', {
        externalApiRef: 'job-ok',
        targetUc: 720,
        expectedCodes: 2,
      });

      expect(res.status).toBe('SUCCESS');
      if (res.status === 'SUCCESS') {
        expect(res.externalApiRef).toBe('job-ok');
        expect(res.midasbuyOrderNumbers).toEqual(['MB-100', 'MB-101']);
        expect(res.characName).toBe('ProGamer');
        expect(res.creditedUc).toBe(720);
      }
    });

    it('returns PARTIAL_MANUAL with exact creditedUc and remainingUc on partial combo failure', async () => {
      const client = createMockSparkClient({
        getJob: vi.fn(async () => ({
          job_id: 'job-partial',
          status: 'done',
          result: {
            results: [
              {
                success: true,
                denomination: 300,
                order_details: {
                  price: 300,
                  rewards: 'UC* 25',
                  order_number: 'MB-325',
                  charac_name: 'HalfWinner',
                },
              },
              {
                success: false,
                err_code: 'REDEEM_CODE_ALREADY_USED',
                msg: 'Already redeemed',
              },
            ],
          },
        })),
      });
      const adapter = new SparkPubgAdapter(client);

      const res = await adapter.pollStatus('ORD-385', {
        externalApiRef: 'job-partial',
        targetUc: 385,
        expectedCodes: 2,
      });

      expect(res.status).toBe('PARTIAL_MANUAL');
      if (res.status === 'PARTIAL_MANUAL') {
        expect(res.creditedUc).toBe(325);
        expect(res.remainingUc).toBe(60);
        expect(res.midasbuyOrderNumbers).toEqual(['MB-325']);
        expect(res.characName).toBe('HalfWinner');
      }
    });

    it('returns FALLBACK_MANUAL when job status is failed', async () => {
      const client = createMockSparkClient({
        getJob: vi.fn(async () => ({
          job_id: 'job-fail',
          status: 'failed',
          error: 'Risk clear timed out',
        })),
      });
      const adapter = new SparkPubgAdapter(client);

      const res = await adapter.pollStatus('ORD-FAIL', {
        externalApiRef: 'job-fail',
        targetUc: 60,
        expectedCodes: 1,
      });

      expect(res.status).toBe('FALLBACK_MANUAL');
    });
  });

  describe('TopupProviderRegistryService live routing safety', () => {
    it('routes legacy pubg_mock providerKey to SparkPubgAdapter outside NODE_ENV=test', async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        const sparkClient = createMockSparkClient({
          lookupPlayer: vi.fn(async () => ({ player_name: 'REAL_SPARK_IGN', openid: 'oid-9' })),
        });
        const registry = new TopupProviderRegistryService([
          new SparkPubgAdapter(sparkClient),
          new PubgMockAdapter(),
        ]);

        const res = await registry.checkNickname('pubg_mock', {
          orderCode: 'nickname-check',
          playerId: '51964452344',
          externalProductId: 'pubg_global_uc',
          packageCode: null,
        });

        expect(res).toEqual({ status: 'FOUND', nickname: 'REAL_SPARK_IGN' });
        expect(sparkClient.lookupPlayer).toHaveBeenCalledWith('51964452344');
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });
  });
});
