import { describe, expect, it } from 'vitest';
import {
  ACTIVE_MS_THRESHOLD,
  DISMISS_COOLDOWN_MS,
  isSignInNudgeDismissed,
  shouldShowSignInNudge,
  USER_BLOCKS_THRESHOLD,
} from './signinNudge';

describe('signinNudge', () => {
  const base = {
    signedIn: false,
    dismissedAt: null as number | null,
    now: 1_000_000,
    activeMs: 0,
    userBlocksAdded: 0,
    shownThisVisit: false,
  };

  it('never shows for signed-in users', () => {
    expect(shouldShowSignInNudge({ ...base, signedIn: true, activeMs: ACTIVE_MS_THRESHOLD + 1 })).toBe(false);
  });

  it('shows after enough active time', () => {
    expect(shouldShowSignInNudge({ ...base, activeMs: ACTIVE_MS_THRESHOLD - 1 })).toBe(false);
    expect(shouldShowSignInNudge({ ...base, activeMs: ACTIVE_MS_THRESHOLD })).toBe(true);
  });

  it('shows after enough user-added blocks', () => {
    expect(shouldShowSignInNudge({ ...base, userBlocksAdded: USER_BLOCKS_THRESHOLD - 1 })).toBe(false);
    expect(shouldShowSignInNudge({ ...base, userBlocksAdded: USER_BLOCKS_THRESHOLD })).toBe(true);
  });

  it('respects dismiss cooldown and once per visit', () => {
    const dismissed = base.now - DISMISS_COOLDOWN_MS + 1000;
    expect(isSignInNudgeDismissed(dismissed, base.now)).toBe(true);
    expect(shouldShowSignInNudge({ ...base, dismissedAt: dismissed, activeMs: ACTIVE_MS_THRESHOLD })).toBe(false);
    expect(shouldShowSignInNudge({ ...base, shownThisVisit: true, activeMs: ACTIVE_MS_THRESHOLD })).toBe(false);
  });
});