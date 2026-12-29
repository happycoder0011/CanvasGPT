import { json, readSession, type CloudEnv } from '../../lib/env';
import { checkRateLimit, clientIp, jsonError } from '../../lib/guard';
import { incrementAnalytics, isAllowedAnalyticsEvent, type AnalyticsEventName } from '../../lib/analyticsEvents';

const MAX_EVENTS_PER_REQUEST = 50;

export const onRequestPost: PagesFunction<CloudEnv> = async ({ request, env }) => {
  if (!env.DB) return json({ ok: true, accepted: 0 });

  const ip = clientIp(request);
  const limited = checkRateLimit(`analytics:ip:${ip}`, { limit: 120, windowMs: 60_000 });
  if (limited) return limited;

  const session = await readSession(request, env);
  const rateKey = session ? `analytics:u:${session.uid}` : `analytics:ip:${ip}`;
  const userLimited = checkRateLimit(rateKey, { limit: 60, windowMs: 60_000 });
  if (userLimited) return userLimited;

  let body: { events?: unknown };
  try {
    body = await request.json() as { events?: unknown };
  } catch {
    return jsonError('Invalid JSON body.', 400);
  }

  if (!Array.isArray(body.events) || !body.events.length) {
    return json({ ok: true, accepted: 0 });
  }
  if (body.events.length > MAX_EVENTS_PER_REQUEST) {
    return jsonError('Too many events in one batch.', 400);
  }

  const counts = new Map<AnalyticsEventName, number>();
  for (const raw of body.events) {
    if (typeof raw === 'string') {
      if (!raw.trim() || !isAllowedAnalyticsEvent(raw)) {
        return jsonError('Unknown analytics event.', 400);
      }
      counts.set(raw, (counts.get(raw) ?? 0) + 1);
      continue;
    }
    if (raw && typeof raw === 'object' && 'name' in raw) {
      const name = String((raw as { name: unknown }).name || '');
      const countRaw = (raw as { count?: unknown }).count;
      const count = typeof countRaw === 'number' && Number.isFinite(countRaw) ? Math.floor(countRaw) : 1;
      if (!name.trim() || !isAllowedAnalyticsEvent(name) || count <= 0) {
        return jsonError('Unknown analytics event.', 400);
      }
      counts.set(name, (counts.get(name) ?? 0) + count);
      continue;
    }
    return jsonError('Unknown analytics event.', 400);
  }

  if (!counts.size) return json({ ok: true, accepted: 0 });

  await incrementAnalytics(env.DB, counts);

  const accepted = [...counts.values()].reduce((a, b) => a + b, 0);
  return json({ ok: true, accepted });
};
