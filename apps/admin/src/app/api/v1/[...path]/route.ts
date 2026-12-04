export const dynamic = 'force-dynamic';

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

async function handleProxy(req: Request, context: RouteContext): Promise<Response> {
  const { path } = await context.params;
  const baseUrl = (process.env.INTERNAL_API_URL ?? 'http://127.0.0.1:4000').replace(/\/$/, '');
  const reqUrl = new URL(req.url);
  const targetUrl = `${baseUrl}/api/v1/${path.join('/')}${reqUrl.search}`;

  const forwardHeaders = new Headers();
  req.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      forwardHeaders.set(key, value);
    }
  });

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body = hasBody ? await req.arrayBuffer() : undefined;

  const upstreamRes = await fetch(targetUrl, {
    method: req.method,
    headers: forwardHeaders,
    body: body && body.byteLength > 0 ? body : undefined,
    redirect: 'manual',
  });

  const resHeaders = new Headers();
  upstreamRes.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower !== 'set-cookie' && !HOP_BY_HOP_HEADERS.has(lower)) {
      resHeaders.set(key, value);
    }
  });

  const setCookies =
    typeof upstreamRes.headers.getSetCookie === 'function'
      ? upstreamRes.headers.getSetCookie()
      : [];
  for (const cookie of setCookies) {
    resHeaders.append('set-cookie', cookie);
  }

  const upstreamBody = await upstreamRes.arrayBuffer();
  return new Response(upstreamBody, {
    status: upstreamRes.status,
    headers: resHeaders,
  });
}

export async function GET(req: Request, context: RouteContext): Promise<Response> {
  return handleProxy(req, context);
}

export async function POST(req: Request, context: RouteContext): Promise<Response> {
  return handleProxy(req, context);
}

export async function PATCH(req: Request, context: RouteContext): Promise<Response> {
  return handleProxy(req, context);
}

export async function PUT(req: Request, context: RouteContext): Promise<Response> {
  return handleProxy(req, context);
}

export async function DELETE(req: Request, context: RouteContext): Promise<Response> {
  return handleProxy(req, context);
}
