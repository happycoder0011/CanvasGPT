import type { WorkspaceIndex } from '@/lib/workspace/tree';

export class CanvasCreateBlockedError extends Error {
  readonly code = 'sign_in_required' as const;
  constructor() {
    super('Sign in with Google to create another canvas.');
    this.name = 'CanvasCreateBlockedError';
  }
}

export interface CanvasGateSession {
  signedIn: boolean;
  oauthConfigured: boolean;
}

let session: CanvasGateSession = { signedIn: false, oauthConfigured: false };

export function setCanvasGateSession(patch: Partial<CanvasGateSession>): void {
  session = { ...session, ...patch };
}

export function getCanvasGateSession(): CanvasGateSession {
  return session;
}

export function countCanvases(index: WorkspaceIndex): number {
  return Object.values(index.nodes).filter((n) => n.type === 'canvas').length;
}

export interface CanvasGateInput {
  signedIn: boolean;
  oauthConfigured: boolean;
  existingCanvasCount: number;
}

/** When false, local dev and grandfathered multi-canvas workspaces stay usable. */
export function canCreateCanvas(input: CanvasGateInput): boolean {
  if (!input.oauthConfigured) return true;
  if (input.signedIn) return true;
  return input.existingCanvasCount < 1;
}

export function assertCanCreateCanvas(index: WorkspaceIndex, sess = getCanvasGateSession()): void {
  if (canCreateCanvas({
    signedIn: sess.signedIn,
    oauthConfigured: sess.oauthConfigured,
    existingCanvasCount: countCanvases(index),
  })) return;
  throw new CanvasCreateBlockedError();
}