export const SIGNIN_NUDGE_DISMISS_KEY = 'cg_signin_nudge_dismissed';
export const ACTIVE_MS_THRESHOLD = 10 * 60 * 1000;
export const USER_BLOCKS_THRESHOLD = 10;
export const DISMISS_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000;

export function readSignInNudgeDismissedAt(storage: Pick<Storage, 'getItem'> = localStorage): number | null {
  try {
    const raw = storage.getItem(SIGNIN_NUDGE_DISMISS_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export function writeSignInNudgeDismissedAt(at: number, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(SIGNIN_NUDGE_DISMISS_KEY, String(at));
  } catch {
    /* ignore */
  }
}

export function isSignInNudgeDismissed(dismissedAt: number | null, now: number): boolean {
  if (dismissedAt === null) return false;
  return now - dismissedAt < DISMISS_COOLDOWN_MS;
}

export interface SignInNudgeInput {
  signedIn: boolean;
  dismissedAt: number | null;
  now: number;
  activeMs: number;
  userBlocksAdded: number;
  shownThisVisit: boolean;
}

export function shouldShowSignInNudge(input: SignInNudgeInput): boolean {
  if (input.signedIn) return false;
  if (input.shownThisVisit) return false;
  if (isSignInNudgeDismissed(input.dismissedAt, input.now)) return false;
  if (input.activeMs >= ACTIVE_MS_THRESHOLD) return true;
  if (input.userBlocksAdded >= USER_BLOCKS_THRESHOLD) return true;
  return false;
}