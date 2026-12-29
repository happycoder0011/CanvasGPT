import type { D1Like } from './env';

export const ALLOWED_ANALYTICS_EVENTS = [
  'app_opened',
  'onboarding_started',
  'onboarding_completed',
  'onboarding_skipped',
  'agent_note_added',
  'manual_block_added',
  'ai_key_added',
  'signin_nudge_shown',
  'signin_nudge_clicked',
  'signin_nudge_dismissed',
  'signed_in',
  'upgrade_prompt_shown',
  'early_access_claimed',
  'checkout_started',
  'export_used',
  'feedback_submitted',
] as const;

export type AnalyticsEventName = (typeof ALLOWED_ANALYTICS_EVENTS)[number];

const allowed = new Set<string>(ALLOWED_ANALYTICS_EVENTS);

export function isAllowedAnalyticsEvent(name: string): name is AnalyticsEventName {
  return allowed.has(name);
}

export function utcDay(iso = new Date().toISOString()): string {
  return iso.slice(0, 10);
}

export async function incrementAnalytics(
  db: D1Like,
  counts: Map<AnalyticsEventName, number>,
  day = utcDay(),
): Promise<void> {
  const stmts = [...counts.entries()].map(([event, count]) => {
    if (count <= 0) return null;
    return db.prepare(
      `INSERT INTO analytics_daily (day, event, count) VALUES (?, ?, ?)
       ON CONFLICT(day, event) DO UPDATE SET count = count + excluded.count`,
    ).bind(day, event, count);
  }).filter(Boolean);
  if (!stmts.length) return;
  await db.batch(stmts as ReturnType<D1Like['prepare']>[]);
}