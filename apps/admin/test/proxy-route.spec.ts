import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '../src/app/api/v1/[...path]/route';

describe('First-party /api/v1/[...path] proxy route', () => {
  const originalFetch = globalThis.fetch;
  const originalApiUrl = process.env.INTERNAL_API_URL;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalApiUrl === undefined) {
      delete process.env.INTERNAL_API_URL;
    } else {
      process.env.INTERNAL_API_URL = originalApiUrl;
    }
    vi.restoreAllMocks();
  });

  it('forwards POST method, cookie, JSON body and preserves multiple Set-Cookie headers', async () => {
    process.env.INTERNAL_API_URL = 'http://api-internal:4000';

    const upstreamHeaders = new Headers({ 'content-type': 'application/json' });
    upstreamHeaders.append('set-cookie', 'ds_access=abc; Path=/; HttpOnly; SameSite=Lax');
    upstreamHeaders.append(
      'set-cookie',
      'ds_refresh=xyz; Path=/api/v1/auth; HttpOnly; SameSite=Lax',
    );

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ requiresTotp: false }), {
        status: 200,
        headers: upstreamHeaders,
      }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const req = new Request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: 'ds_access=old_token',
      },
      body: JSON.stringify({ email: 'admin@dsdukan.local', password: 'Password123!' }),
    });

    const res = await POST(req, { params: Promise.resolve({ path: ['auth', 'login'] }) });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [targetUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(targetUrl).toBe('http://api-internal:4000/api/v1/auth/login');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('cookie')).toBe('ds_access=old_token');

    expect(res.status).toBe(200);
    const setCookies = res.headers.getSetCookie();
    expect(setCookies).toHaveLength(2);
    expect(setCookies[0]).toContain('ds_access=abc');
    expect(setCookies[1]).toContain('ds_refresh=xyz');
  });

  it('forwards GET query string parameters cleanly', async () => {
    process.env.INTERNAL_API_URL = 'http://127.0.0.1:4000';

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ items: [], total: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const req = new Request('http://localhost:3000/api/v1/audit-logs?module=staff&page=2', {
      method: 'GET',
      headers: { cookie: 'ds_access=token123' },
    });

    const res = await GET(req, { params: Promise.resolve({ path: ['audit-logs'] }) });
    expect(res.status).toBe(200);
    const [targetUrl] = fetchMock.mock.calls[0] as [string];
    expect(targetUrl).toBe('http://127.0.0.1:4000/api/v1/audit-logs?module=staff&page=2');
  });
});
