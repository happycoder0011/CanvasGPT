/**
 * POST /api/agent/chat  {provider, baseUrl?, model, messages, tools?, schema?}
 * Thin Pages Function over the shared proxy core (client/src/lib/providers/proxy.ts).
 * The key comes per request in X-API-Key; server env vars are only a fallback. Never logged.
 */
import { handleAgent, type ProxyEnv } from '../../../client/src/lib/providers/proxy';

export const onRequestPost: PagesFunction<ProxyEnv> = async ({ request, env }) => {
  let body: unknown;
  try { body = await request.json(); } catch { body = null; }
  const out = await handleAgent({ action: 'chat', headers: request.headers, body, env });
  return new Response(JSON.stringify(out.body), { status: out.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
};
