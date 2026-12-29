/**
 * POST /api/agent/chat  {provider, baseUrl?, model, messages, tools?, schema?}
 * Browser X-API-Key is preferred. Shared GEMINI_API_KEY requires a signed-in session
 * and durable D1 daily caps. Speech-to-text never uses the shared Gemini key.
 */
import { handleAgent, usesSharedGeminiKey, type ProxyEnv } from '../../../client/src/lib/providers/proxy';
import { DEFAULT_PROVIDER, isProviderId } from '../../../client/src/lib/providers/registry';
import type { CloudEnv } from '../../lib/env';
import { requireSharedGeminiAccess } from '../../lib/sharedGeminiGate';

type AgentEnv = CloudEnv & ProxyEnv;

export const onRequestPost: PagesFunction<AgentEnv> = async ({ request, env }) => {
  let body: unknown;
  try { body = await request.json(); } catch { body = null; }

  const record = body && typeof body === 'object' && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {};
  const rawProvider = record.provider ?? DEFAULT_PROVIDER;
  const provider = typeof rawProvider === 'string' && isProviderId(rawProvider)
    ? rawProvider
    : DEFAULT_PROVIDER;

  if (usesSharedGeminiKey(provider, request.headers, env)) {
    const messages = Array.isArray(record.messages) ? record.messages : [];
    const inputText = JSON.stringify(messages).slice(0, 200_000);
    const gate = await requireSharedGeminiAccess(request, env, 'agent', inputText);
    if (!gate.ok) {
      const payload = await gate.response.clone().json().catch(() => ({})) as {
        error?: string;
        code?: string;
        userRemaining?: number;
        userLimit?: number;
      };
      return new Response(JSON.stringify({
        error: {
          message: payload.error || 'Free Gemini is unavailable.',
          code: payload.code || 'shared_gemini',
          status: gate.response.status,
          provider: 'gemini',
          userRemaining: payload.userRemaining,
          userLimit: payload.userLimit,
        },
      }), {
        status: gate.response.status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    const out = await handleAgent({ action: 'chat', headers: request.headers, body, env });
    return new Response(JSON.stringify(out.body), {
      status: out.status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-Shared-Gemini-Remaining': String(gate.userRemaining),
        ...(out.headers || {}),
      },
    });
  }

  const out = await handleAgent({ action: 'chat', headers: request.headers, body, env });
  return new Response(JSON.stringify(out.body), {
    status: out.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(out.headers || {}) },
  });
};
