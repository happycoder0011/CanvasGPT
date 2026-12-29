import { createCheckoutSession, dodoConfigured, type DodoPlan } from '../../lib/dodo';
import { json, originOf, requireSignedIn, type CloudEnv } from '../../lib/env';

function parsePlan(raw: unknown): DodoPlan | null {
  return raw === 'monthly' || raw === 'annual' ? raw : null;
}

/** Create a Dodo checkout session for the signed-in user ($5/month or $48/year). */
export const onRequestPost: PagesFunction<CloudEnv> = async ({ request, env }) => {
  if (!dodoConfigured(env)) {
    return json({ error: 'Checkout is not configured. Request to pay by email instead.' }, 503);
  }
  const gate = await requireSignedIn(request, env);
  if (!gate.ok) return gate.response;

  const body = await request.json().catch(() => ({})) as { plan?: unknown };
  const plan = parsePlan(body.plan) || 'monthly';
  try {
    const session = await createCheckoutSession({
      env,
      plan,
      userId: gate.user.id,
      email: gate.user.email,
      name: gate.user.name,
      returnUrl: `${originOf(request)}/app?billing=ok`,
    });
    return json({
      ok: true,
      plan: session.plan,
      sessionId: session.sessionId,
      checkoutUrl: session.checkoutUrl,
    });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Checkout failed' }, 502);
  }
};
