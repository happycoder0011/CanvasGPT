import { describe, expect, it } from 'vitest';
import { canCreateCanvas, countCanvases } from './canvasGate';
import { createNode, emptyIndex } from '@/lib/workspace/tree';

describe('canvasGate', () => {
  it('counts canvases in the workspace index', () => {
    let ix = createNode(emptyIndex(), 'canvas', 'A', null, 'c1');
    ix = createNode(ix, 'folder', 'F', null, 'f1');
    ix = createNode(ix, 'canvas', 'B', 'f1', 'c2');
    expect(countCanvases(ix)).toBe(2);
  });

  it('does not enforce when OAuth is not configured', () => {
    expect(canCreateCanvas({ signedIn: false, oauthConfigured: false, existingCanvasCount: 5 })).toBe(true);
  });

  it('allows unlimited canvases when signed in', () => {
    expect(canCreateCanvas({ signedIn: true, oauthConfigured: true, existingCanvasCount: 99 })).toBe(true);
  });

  it('blocks a second canvas for signed-out users when OAuth is on', () => {
    expect(canCreateCanvas({ signedIn: false, oauthConfigured: true, existingCanvasCount: 0 })).toBe(true);
    expect(canCreateCanvas({ signedIn: false, oauthConfigured: true, existingCanvasCount: 1 })).toBe(false);
    expect(canCreateCanvas({ signedIn: false, oauthConfigured: true, existingCanvasCount: 3 })).toBe(false);
  });
});