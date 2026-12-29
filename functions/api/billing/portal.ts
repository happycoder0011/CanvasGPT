import { createCustomerPortalSession, dodoConfigured } from '../../lib/dodo';
import { json, originOf, requireSignedIn, type CloudEnv } from '../../lib/env';

/** Open the Dodo customer portal so subscribers can manage or cancel. */
export const onRequestPost: PagesFunction<CloudEnv> = async ({ request, env }) => {
  if (!dodoConfigured(env)) {
    return json({ error: 'Billing portal is not configured.' }, 503);
  }
  const gate = await requireSignedIn(request, env);
  if (!gate.ok) return gate.response;

  const customerId = gate.user.dodo_customer_id;
  if (!customerId) {
    return json({ error: 'No billing customer on this account yet. Upgrade first.' }, 400);
  }

  try {
    const session = await createCustomerPortalSession({
      env,
      customerId,
      returnUrl: `${originOf(request)}/app`,
    });
    return json({ ok: true, link: session.link });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Portal failed' }, 502);
  }
};
