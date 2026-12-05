/** GET /api/agent/status → {providers: {xai: boolean, …}}: which providers have a server-side key. Booleans only. */
import { handleAgent, type ProxyEnv } from '../../../client/src/lib/providers/proxy';

export const onRequestGet: PagesFunction<ProxyEnv> = async ({ request, env }) => {
  const out = await handleAgent({ action: 'status', headers: request.headers, env });
  return new Response(JSON.stringify(out.body), { status: out.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
};
