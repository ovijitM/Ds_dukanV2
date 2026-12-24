import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SparkApiClient,
  SparkHttpError,
} from '../src/modules/fulfillment/adapters/spark/spark-api.client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('SparkApiClient', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function createClient(nowMs = 1_700_000_000_000) {
    return new SparkApiClient(undefined, {
      baseUrl: 'https://spark.test',
      apiKey: 'secret-spark-key',
      retryBackoffMs: [0, 0],
      maxSubmitRetries: 2,
      sleep: async () => undefined,
      now: () => nowMs,
    });
  }

  it('sends X-API-Key header on core endpoints', async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)['X-API-Key']).toBe('secret-spark-key');
      if (String(url).endsWith('/v1/me')) {
        return jsonResponse({ balance: '42.50', api_access: 'full', has_api_subscription: true });
      }
      if (String(url).endsWith('/v1/quota')) {
        return jsonResponse({ total_requests_left_approx: 50 });
      }
      if (String(url).endsWith('/v1/stock/summary')) {
        return jsonResponse({ by_denomination_uc: { '60': 10 } });
      }
      return jsonResponse({});
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = createClient();
    const [me, quota, stock] = await Promise.all([
      client.getMe(),
      client.getQuota(),
      client.getStockSummary(),
    ]);

    expect(me.api_access).toBe('full');
    expect(quota.total_requests_left_approx).toBe(50);
    expect(stock.by_denomination_uc?.['60']).toBe(10);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('deduplicates 502 gateway drop using GET /v1/jobs?limit=10 and never double-submits', async () => {
    const nowMs = 1_700_000_100_000;
    let postCalls = 0;

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (init?.method === 'POST' && target.endsWith('/v1/jobs/stock-redeem')) {
        postCalls += 1;
        return new Response('<html>502 Bad Gateway</html>', { status: 502 });
      }
      if (init?.method === 'GET' && target.includes('/v1/jobs?limit=10')) {
        return jsonResponse({
          jobs: [
            {
              job_id: 'job-existing-502',
              status: 'running',
              type: 'stock_redeem',
              player_id: '5123456789',
              picks: { '60': 1, '325': 1 }, // intentionally different key order
              created_at: new Date(nowMs - 15_000).toISOString(),
            },
          ],
        });
      }
      throw new Error(`Unexpected request: ${init?.method} ${target}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = createClient(nowMs);
    const job = await client.submitStockRedeem('5123456789', { '325': 1, '60': 1 });

    expect(job.job_id).toBe('job-existing-502');
    expect(postCalls).toBe(1);
  });

  it('retries POST after 502 when recent jobs have no matching entry within 120s', async () => {
    const nowMs = 1_700_000_500_000;
    let postCalls = 0;

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (init?.method === 'POST' && target.endsWith('/v1/jobs/stock-redeem')) {
        postCalls += 1;
        if (postCalls === 1) {
          return new Response('Gateway Timeout', { status: 524 });
        }
        return jsonResponse({ job_id: 'job-retried-ok', status: 'pending' });
      }
      if (init?.method === 'GET' && target.includes('/v1/jobs?limit=10')) {
        return jsonResponse({
          jobs: [
            {
              job_id: 'job-too-old',
              status: 'done',
              type: 'stock_redeem',
              player_id: '5123456789',
              picks: { '60': 1 },
              created_at: new Date(nowMs - 200_000).toISOString(), // older than 120s
            },
          ],
        });
      }
      throw new Error(`Unexpected request: ${target}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = createClient(nowMs);
    const job = await client.submitStockRedeem('5123456789', { '60': 1 });

    expect(job.job_id).toBe('job-retried-ok');
    expect(postCalls).toBe(2);
  });

  it('does NOT gateway-dedupe-retry when 502/503 returns JSON detail.error LOOKUP_FAILED or SERVICE_UNAVAILABLE', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ detail: { error: 'LOOKUP_FAILED', message: 'Upstream lookup failed' } }, 502),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const client = createClient();
    await expect(client.submitStockRedeem('5123456789', { '60': 1 })).rejects.toBeInstanceOf(
      SparkHttpError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
