
/**
 * MonitorFlare — Cloudflare Pages Advanced Mode
 *
 * Ferdium deployment:
 * - /api/* is forwarded through the BACKEND Service Binding.
 * - All other requests serve frontend assets with SPA fallback.
 *
 * The backend does not require a public URL.
 */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const corsHeaders = buildCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: corsHeaders,
      });
    }

    if (url.pathname.startsWith('/api/')) {
      if (!env.BACKEND) {
        return Response.json(
          { error: 'BACKEND service binding is not configured' },
          { status: 503 }
        );
      }

      const targetUrl = new URL(request.url);
      targetUrl.pathname = url.pathname.slice(4);

      const proxyRequest = new Request(targetUrl, {
        method: request.method,
        headers: request.headers,
        body: ['GET', 'HEAD'].includes(request.method)
          ? undefined
          : request.body,
        redirect: 'manual',
      });

      const response = await env.BACKEND.fetch(proxyRequest);
      const headers = new Headers(response.headers);

      for (const [key, value] of Object.entries(corsHeaders)) {
        headers.set(key, value);
      }

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    const assetResponse = await env.ASSETS.fetch(request);

    if (assetResponse.status === 404) {
      const indexUrl = new URL('/', url.origin);
      return env.ASSETS.fetch(new Request(indexUrl, request));
    }

    return assetResponse;
  },
};

function buildCorsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGIN || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);

  const allowOrigin = allowed.length === 0
    ? (
        origin &&
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
          ? origin
          : ''
      )
    : (origin && allowed.includes(origin) ? origin : allowed[0]);

  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin',
  };

  if (allowOrigin) {
    headers['Access-Control-Allow-Origin'] = allowOrigin;
  }

  return headers;
}
// Ferdium Status - production deployment