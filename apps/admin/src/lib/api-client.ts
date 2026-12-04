export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let refreshInFlight: Promise<boolean> | null = null;

async function attemptSessionRefresh(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch('/api/v1/auth/refresh', {
      method: 'POST',
      credentials: 'include',
    })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

const SKIP_REFRESH_PATHS = new Set(['/auth/login', '/auth/verify-totp', '/auth/refresh']);

/** Executes a first-party API call via /api/v1 proxy with automatic single-flight cookie refresh on 401. */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `/api/v1${normalizedPath}`;

  const doRequest = async (): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    return fetch(url, {
      ...init,
      headers,
      credentials: 'include',
    });
  };

  let res = await doRequest();

  if (res.status === 401 && !SKIP_REFRESH_PATHS.has(normalizedPath)) {
    const refreshed = await attemptSessionRefresh();
    if (refreshed) {
      res = await doRequest();
    }
  }

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let details: unknown;
    try {
      const errBody = (await res.json()) as { message?: string | string[]; errors?: unknown };
      if (Array.isArray(errBody.message)) {
        message = errBody.message.join(', ');
      } else if (typeof errBody.message === 'string') {
        message = errBody.message;
      }
      details = errBody.errors;
    } catch {
      // ignore non-JSON error body
    }
    throw new ApiError(res.status, message, details);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}
