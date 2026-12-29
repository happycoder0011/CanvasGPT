/**
 * Lightweight first-party analytics. Batches allowlisted events to the server.
 * Never send note content, canvas titles, emails, or API keys.
 */

export const ANALYTICS_EVENTS = [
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

export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[number];

const ALLOWED = new Set<string>(ANALYTICS_EVENTS);
const queue = new Map<string, number>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;

function dntEnabled(): boolean {
  try {
    const nav = navigator as Navigator & { doNotTrack?: string; msDoNotTrack?: string };
    const v = nav.doNotTrack || nav.msDoNotTrack || (window as Window & { doNotTrack?: string }).doNotTrack;
    return v === '1' || v === 'yes';
  } catch {
    return false;
  }
}

export function track(event: string) {
  if (!ALLOWED.has(event) || dntEnabled()) return;
  queue.set(event, (queue.get(event) || 0) + 1);
  if (!flushTimer) flushTimer = setTimeout(() => { void flushAnalytics(); }, 10_000);
  if ([...queue.values()].reduce((a, b) => a + b, 0) >= 20) void flushAnalytics();
}

export async function flushAnalytics() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (dntEnabled() || queue.size === 0) {
    queue.clear();
    return;
  }
  const events = [...queue.entries()].map(([name, count]) => ({ name, count }));
  queue.clear();
  try {
    await fetch('/api/analytics/events', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Origin: location.origin },
      body: JSON.stringify({ events }),
      keepalive: true,
    });
  } catch {
    // Drop on failure — counters are best-effort.
  }
}

/** Call once from the app shell. */
export function initAnalytics() {
  if (started || dntEnabled()) return;
  started = true;
  track('app_opened');
  window.addEventListener('pagehide', () => { void flushAnalytics(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flushAnalytics();
  });
}
