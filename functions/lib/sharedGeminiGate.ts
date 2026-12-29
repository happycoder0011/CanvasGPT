/**
 * Gate every shared-GEMINI_API_KEY spend: signed-in Google session, D1 daily caps,
 * input token cap. Turnstile is enforced in _middleware when configured.
 */
import { json, readSession, type CloudEnv } from './env';
import {
  consumeSharedAi,
  inputWithinTokenCap,
  maxInputTokens,
  remainingForUser,
  sharedCapErrorMessage,
  sharedGeminiEnabled,
  type SharedAiKind,
} from './aiUsage';

export function sharedGeminiJsonError(
  status: number,
  message: string,
  extra: Record<string, unknown> = {},
): Response {
  return json({ error: message, code: extra.code ?? 'shared_gemini', ...extra }, status);
}

export async function requireSharedGeminiAccess(
  request: Request,
  env: CloudEnv,
  kind: SharedAiKind,
  inputText: string,
): Promise<
  | { ok: true; userId: string; userRemaining: number; userLimit: number }
  | { ok: false; response: Response }
> {
  if (!sharedGeminiEnabled(env) || !(env.GEMINI_API_KEY || '').trim()) {
    return {
      ok: false,
      response: sharedGeminiJsonError(503, 'Free Gemini is not configured on the server.', { code: 'not_configured' }),
    };
  }

  const session = await readSession(request, env);
  if (!session) {
    return {
      ok: false,
      response: sharedGeminiJsonError(
        401,
        'Sign in with Google to use free Gemini, or add your own AI key.',
        { code: 'sign_in_required', signedIn: false },
      ),
    };
  }

  if (!env.DB) {
    return {
      ok: false,
      response: sharedGeminiJsonError(503, 'Cloud database is required for free Gemini limits.', { code: 'not_configured' }),
    };
  }

  if (!inputWithinTokenCap(inputText, env)) {
    return {
      ok: false,
      response: sharedGeminiJsonError(
        413,
        `Prompt is too long for free Gemini (max ~${maxInputTokens(env)} tokens). Shorten it or use your own key.`,
        { code: 'input_too_long' },
      ),
    };
  }

  const used = await consumeSharedAi(env.DB, env, session.uid, kind);
  if (!used.ok) {
    // 403 (not 429) so clients do not retry/backoff as a soft rate limit.
    return {
      ok: false,
      response: sharedGeminiJsonError(403, sharedCapErrorMessage(used.code), {
        code: used.code,
        userRemaining: used.userRemaining,
        userLimit: used.userLimit,
        signedIn: true,
      }),
    };
  }

  return {
    ok: true,
    userId: session.uid,
    userRemaining: used.userRemaining,
    userLimit: used.userLimit,
  };
}

export async function sharedGeminiStatusPayload(request: Request, env: CloudEnv) {
  const enabled = sharedGeminiEnabled(env);
  const session = await readSession(request, env);
  const base = {
    available: enabled,
    requiresSignIn: true,
    signedIn: !!session,
    userLimit: enabled ? (await import('./aiUsage')).userDailyLimit(env) : 0,
  };
  if (!enabled || !session || !env.DB) {
    return {
      ...base,
      userRemaining: null as number | null,
    };
  }
  const rem = await remainingForUser(env.DB, env, session.uid, 'agent');
  return {
    ...base,
    userRemaining: Math.min(rem.userRemaining, rem.siteRemaining),
    userLimit: rem.userLimit,
  };
}
