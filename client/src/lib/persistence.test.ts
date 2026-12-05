import { describe, expect, it } from 'vitest';
import { CANVAS_EXPIRY_WARNING_MS, CANVAS_STATE_TTL_MS, DAY_MS, daysUntilExpiry, isCanvasStateExpired, shouldWarnExpiry } from './persistence';

describe('isCanvasStateExpired', () => {
  const now = 1_700_000_000_000;

  it('keeps state inside the TTL window', () => {
    expect(isCanvasStateExpired(now - CANVAS_STATE_TTL_MS + 1, now)).toBe(false);
  });

  it('expires state older than the TTL', () => {
    expect(isCanvasStateExpired(now - CANVAS_STATE_TTL_MS - 1, now)).toBe(true);
  });

  it('treats missing or invalid lastActive as expired', () => {
    expect(isCanvasStateExpired(0, now)).toBe(true);
    expect(isCanvasStateExpired(Number.NaN, now)).toBe(true);
  });

  it('honours a custom TTL', () => {
    expect(isCanvasStateExpired(now - 10, now, 5)).toBe(true);
    expect(isCanvasStateExpired(now - 2, now, 5)).toBe(false);
  });
});

describe('retention: 30-day TTL and 5-day warning', () => {
  const now = 1_800_000_000_000;
  it('uses 30 days of inactivity and a 5-day warning window by default', () => {
    expect(CANVAS_STATE_TTL_MS).toBe(30 * DAY_MS);
    expect(CANVAS_EXPIRY_WARNING_MS).toBe(5 * DAY_MS);
  });
  it('counts whole days left, rounding up', () => {
    expect(daysUntilExpiry(now, now)).toBe(30);
    expect(daysUntilExpiry(now - 25 * DAY_MS, now)).toBe(5);
    expect(daysUntilExpiry(now - 25 * DAY_MS - 1, now)).toBe(5); // 4.99… days → 5
    expect(daysUntilExpiry(now - 29.5 * DAY_MS, now)).toBe(1);
    expect(daysUntilExpiry(now - 30 * DAY_MS - 1, now)).toBeLessThanOrEqual(0);
  });
  it('warns at 5 days left or fewer, not before', () => {
    expect(shouldWarnExpiry(now - 24.9 * DAY_MS, now)).toBe(false); // 5.1 days left
    expect(shouldWarnExpiry(now - 25 * DAY_MS, now)).toBe(true); // exactly 5 left
    expect(shouldWarnExpiry(now - 29 * DAY_MS, now)).toBe(true);
    expect(shouldWarnExpiry(now - 31 * DAY_MS, now)).toBe(true); // expired but open
    expect(shouldWarnExpiry(0, now)).toBe(false);
  });
  it('honours custom TTL and warning constants', () => {
    expect(shouldWarnExpiry(now - 6 * DAY_MS, now, 7 * DAY_MS, 2 * DAY_MS)).toBe(true);
    expect(shouldWarnExpiry(now - 4 * DAY_MS, now, 7 * DAY_MS, 2 * DAY_MS)).toBe(false);
    expect(daysUntilExpiry(now - 6 * DAY_MS, now, 7 * DAY_MS)).toBe(1);
  });
});
