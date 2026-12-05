import { describe, expect, it } from 'vitest';
import { CANVAS_STATE_TTL_MS, isCanvasStateExpired } from './persistence';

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
