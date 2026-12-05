/** POST /api/agent/models  {provider, baseUrl?} + X-API-Key → {models: string[]} (proxied to avoid CORS). */
import { handleAgent, type ProxyEnv } from '../../../client/src/lib/providers/proxy';

export const onRequestPost: PagesFunction<ProxyEnv> = async ({ request, env }) => {
  let body: unknown;
  try { body = await request.json(); } catch { body = null; }
  const out = await handleAgent({ action: 'models', headers: request.headers, body, env });
  return new Response(JSON.stringify(out.body), { status: out.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
};
