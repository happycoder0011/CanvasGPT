/**
 * GET /api/agent/status → provider booleans + shared Gemini free-trial remaining.
 * Never includes key material.
 */
import { handleAgent, type ProxyEnv } from '../../../client/src/lib/providers/proxy';
import type { CloudEnv } from '../../lib/env';
import { sharedGeminiStatusPayload } from '../../lib/sharedGeminiGate';

type AgentEnv = CloudEnv & ProxyEnv;

export const onRequestGet: PagesFunction<AgentEnv> = async ({ request, env }) => {
  const out = await handleAgent({ action: 'status', headers: request.headers, env });
  const sharedGemini = await sharedGeminiStatusPayload(request, env);
  const body = typeof out.body === 'object' && out.body
    ? { ...(out.body as Record<string, unknown>), sharedGemini }
    : { providers: {}, sharedGemini };
  return new Response(JSON.stringify(body), {
    status: out.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
};
