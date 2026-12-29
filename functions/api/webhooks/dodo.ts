import {
  applyDodoWebhookEvent,
  dodoConfigured,
  markWebhookEvent,
  verifyDodoWebhook,
  webhookEventSeen,
  type DodoWebhookPayload,
} from '../../lib/dodo';
import { json, type CloudEnv } from '../../lib/env';

export const onRequestPost: PagesFunction<CloudEnv> = async ({ request, env }) => {
  if (!dodoConfigured(env) || !env.DODO_PAYMENTS_WEBHOOK_SECRET) {
    return json({ error: 'Webhook not configured' }, 503);
  }
  if (!env.DB) return json({ error: 'Database not configured' }, 503);

  const webhookId = request.headers.get('webhook-id') || '';
  const webhookTimestamp = request.headers.get('webhook-timestamp') || '';
  const webhookSignature = request.headers.get('webhook-signature') || '';
  const rawBody = await request.text();

  const valid = await verifyDodoWebhook({
    secret: env.DODO_PAYMENTS_WEBHOOK_SECRET,
    rawBody,
    id: webhookId,
    timestamp: webhookTimestamp,
    signatureHeader: webhookSignature,
  });
  if (!valid) return json({ error: 'Invalid webhook signature' }, 401);

  if (!webhookId) return json({ error: 'Missing webhook-id' }, 400);

  if (await webhookEventSeen(env.DB, webhookId)) {
    return json({ ok: true, duplicate: true });
  }

  let payload: DodoWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as DodoWebhookPayload;
  } catch {
    return json({ error: 'Invalid JSON payload' }, 400);
  }

  try {
    await applyDodoWebhookEvent(env.DB, payload);
    await markWebhookEvent(env.DB, webhookId);
    return json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Webhook processing failed';
    return json({ error: message }, 500);
  }
};