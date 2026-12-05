import { describe, expect, it } from 'vitest';
import { classifyQueueError, collapseRetrySnapshots } from './runtime';
import { LLMError } from './llm';

describe('classifyQueueError', () => {
  it('maps 401/403 to auth, 429/503 to rate (with Retry-After), the rest to failures', () => {
    expect(classifyQueueError(new LLMError('bad', 401))).toEqual({ kind: 'auth' });
    expect(classifyQueueError(new LLMError('bad', 403))).toEqual({ kind: 'auth' });
    expect(classifyQueueError(new LLMError('slow', 429, 'rate_limit', 12))).toMatchObject({ kind: 'rate', retryAfterMs: 12_000 });
    expect(classifyQueueError(new LLMError('busy', 503))).toMatchObject({ kind: 'rate', retryAfterMs: undefined });
    expect(classifyQueueError(new LLMError('invalid', 422, 'invalid_output'))).toEqual({ kind: 'fail', message: 'invalid' });
    expect(classifyQueueError(new Error('No AI provider configured'))).toMatchObject({ kind: 'fail' });
  });
});

describe('one undo step per note', () => {
  const s = (at: number) => ({ at });
  it('keeps the first attempt\'s snapshot and drops the retry\'s', () => {
    // stack before the retry attempt: [older, prior]; the retry pushed a new one at index 2.
    expect(collapseRetrySnapshots([s(1), s(2), s(3)], 2, 2)).toEqual([s(1), s(2)]);
  });
  it('does nothing for a first attempt, a missing prior, or when no snapshot was pushed', () => {
    const stack = [s(1), s(2)];
    expect(collapseRetrySnapshots(stack, 1, undefined)).toBe(stack);
    expect(collapseRetrySnapshots(stack, 2, 2)).toBe(stack);
    expect(collapseRetrySnapshots(stack, 1, 99)).toBe(stack);
  });
});
