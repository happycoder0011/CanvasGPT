import { readSession, type CloudEnv } from './lib/env';
import { capRequestBody, checkRateLimit, guardApiRequest, rateLimitFor, rateLimitKey } from './lib/guard';
import { requireHuman, turnstileConfigured, withCookie } from './lib/turnstile';

function needsHuman(pathname: string, method: string): string | null {
  if (method !== 'POST' && method !== 'PUT' && method !== 'DELETE') return null;
  if (pathname.startsWith('/api/ai/')) return 'ai';
  if (pathname.startsWith('/api/agent/') && pathname !== '/api/agent/status') return 'agent';
  return null;
}

export const onRequest: PagesFunction<CloudEnv> = async (context) => {
  const url = new URL(context.request.url);
  const pathname = url.pathname.replace(/\/$/, '') || '/';
  if (!pathname.startsWith('/api/')) return context.next();

  const blocked = guardApiRequest(context.request);
  if (blocked) return blocked;

  const session = await readSession(context.request, context.env);
  if (session) {
    const userLimited = checkRateLimit(rateLimitKey(context.request, session.uid), rateLimitFor(pathname));
    if (userLimited) return userLimited;
  }

  const capped = await capRequestBody(context.request, pathname);
  if (capped instanceof Response) return capped;

  const action = needsHuman(pathname, capped.method);
  if (action && turnstileConfigured(context.env)) {
    const human = await requireHuman(capped, context.env, action);
    if (!human.ok) return human.response;
    const response = await context.next(capped);
    return withCookie(response, human.setCookie);
  }

  return context.next(capped);
};
