/**
 * The canvas camera + canvas-level input, in one place.
 *
 * Gesture                                        Result
 * ─────────────────────────────────────────────  ─────────────────────────────────────────
 * Trackpad two-finger scroll                     pan
 * Trackpad pinch / Cmd|Ctrl + wheel              zoom around the cursor (never the page)
 * Mouse wheel                                    zoom around the cursor
 * Shift + mouse wheel                            pan horizontally
 * Drag on empty canvas                           pan (grab / grabbing cursor)
 * Space + drag, middle-button drag, Hand tool    pan from anywhere, even over nodes
 * Shift + drag on empty canvas                   marquee select (see lib/marquee.ts)
 * One finger on empty canvas / two-finger pinch  pan / zoom + pan (touch)
 * Cmd|Ctrl  +  /  -  /  0                        zoom in / out / reset to 100% (animated)
 * Shift+1 / Shift+2                              fit all / zoom to selection (animated)
 * Arrow keys                                     pan (nothing selected) or nudge the selection (Shift = bigger)
 * Enter                                          edit the selected node
 * ?                                              keyboard help
 *
 * Node press / drag / click / edit lives in components/blocks/BlockRenderer.tsx and lib/drag.ts;
 * everything that moves the camera goes through here. Zoom is clamped to 10%–400%.
 */
import { beginMarquee } from '@/lib/marquee';
import { useCanvasStore } from '@/stores/canvas.store';
import { useUIStore } from '@/stores/ui.store';
import { visualRect } from '@/lib/collapse';
import {
  fitBounds, interpretWheel, lerpViewport, newWheelState, pinchViewport, stepZoom, unionBounds, zoomAtPoint,
  type Bounds,
} from '@/lib/camera';
import type { CanvasViewport, Position, Size } from '@/types';

let root: HTMLElement | null = null;
let spaceDown = false;
let anim: number | null = null;

const store = () => useCanvasStore.getState();

export function viewSize(): Size {
  return { width: root?.clientWidth || window.innerWidth, height: root?.clientHeight || window.innerHeight };
}

/** Client coordinates → canvas-element coordinates (the viewport's screen space). */
export function toCanvasPoint(clientX: number, clientY: number): Position {
  const r = root?.getBoundingClientRect();
  return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
}

export function cancelCameraAnimation() {
  if (anim !== null) { cancelAnimationFrame(anim); anim = null; }
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Smoothly move the camera (buttons, shortcuts). Gestures call setViewport directly: immediate. */
export function animateViewport(target: CanvasViewport, ms = 220) {
  cancelCameraAnimation();
  const from = { ...store().viewport };
  if (reducedMotion() || ms <= 0) { store().setViewport(target); return; }
  const t0 = performance.now();
  const tick = (now: number) => {
    const t = Math.min(1, (now - t0) / ms);
    store().setViewport(t >= 1 ? target : lerpViewport(from, target, t));
    anim = t >= 1 ? null : requestAnimationFrame(tick);
  };
  anim = requestAnimationFrame(tick);
}

function zoomAboutCenter(zoom: number) {
  const v = viewSize();
  animateViewport(zoomAtPoint(store().viewport, zoom, { x: v.width / 2, y: v.height / 2 }));
}

function boundsOf(ids?: string[]): Bounds | null {
  const s = store();
  const list = (ids ?? Object.keys(s.blocks)).map((id) => s.blocks[id]).filter(Boolean);
  return unionBounds(list.map((b) => visualRect(b!)));
}

export const cameraActions = {
  zoomIn: () => zoomAboutCenter(stepZoom(store().viewport.zoom, 1)),
  zoomOut: () => zoomAboutCenter(stepZoom(store().viewport.zoom, -1)),
  /** 100%, keeping whatever is at the centre of the view there. */
  reset: () => zoomAboutCenter(1),
  fitAll: () => {
    const b = boundsOf();
    animateViewport(b ? fitBounds(b, viewSize(), 80, 1) : { x: 0, y: 0, zoom: 1 });
  },
  fitSelection: () => {
    const ids = store().selectedBlockIds;
    const b = ids.length ? boundsOf(ids) : null;
    if (b) animateViewport(fitBounds(b, viewSize(), 100, 2));
    else cameraActions.fitAll();
  },
};

let lastNudgeAt = 0;
const isTextTarget = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};
/** Keys typed into a field, or while an IME is composing, are never camera shortcuts. */
const isTyping = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229 || isTextTarget(e.target) || isTextTarget(document.activeElement);

// ── pan sessions (mouse, pen and a single touch) ──────────────────────────────────────

interface PanSession { id: number; last: Position; origin: Position; moved: boolean; threshold: number }
let pan: PanSession | null = null;

function endPan(e: PointerEvent | null) {
  if (!pan) return;
  window.removeEventListener('pointermove', onPanMove, true);
  window.removeEventListener('pointerup', onPanEnd, true);
  window.removeEventListener('pointercancel', onPanEnd, true);
  if (pan.moved) {
    delete document.documentElement.dataset.dragging;
    // A pan must not end in a click that deselects.
    const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
  }
  pan = null;
  void e;
}

function onPanMove(e: PointerEvent) {
  if (!pan || e.pointerId !== pan.id || touches.size > 1) return;
  if (!pan.moved) {
    if (Math.hypot(e.clientX - pan.origin.x, e.clientY - pan.origin.y) < pan.threshold) return;
    pan.moved = true;
    cancelCameraAnimation();
    document.documentElement.dataset.dragging = '1';
  }
  store().pan(e.clientX - pan.last.x, e.clientY - pan.last.y);
  pan.last = { x: e.clientX, y: e.clientY };
}
function onPanEnd(e: PointerEvent) { if (pan && e.pointerId === pan.id) endPan(e); }

/** Start panning with this pointer (also used by nodes when a touch moves before the long-press). */
export function beginPan(p: { pointerId: number; clientX: number; clientY: number }, threshold = 3) {
  if (pan) endPan(null);
  pan = { id: p.pointerId, last: { x: p.clientX, y: p.clientY }, origin: { x: p.clientX, y: p.clientY }, moved: false, threshold };
  window.addEventListener('pointermove', onPanMove, true);
  window.addEventListener('pointerup', onPanEnd, true);
  window.addEventListener('pointercancel', onPanEnd, true);
}

// ── touch pinch ───────────────────────────────────────────────────────────────────────

const touches = new Map<number, Position>();
let pinch: { start: CanvasViewport; c0: Position; d0: number } | null = null;

const touchCenter = () => {
  const pts = [...touches.values()];
  return { x: (pts[0]!.x + pts[1]!.x) / 2, y: (pts[0]!.y + pts[1]!.y) / 2, d: Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y) || 1 };
};

function onTouchTrackMove(e: PointerEvent) {
  if (e.pointerType !== 'touch' || !touches.has(e.pointerId)) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && touches.size >= 2) {
    const c = touchCenter();
    store().setViewport(pinchViewport(pinch.start, pinch.c0, toCanvasPoint(c.x, c.y), c.d / pinch.d0));
  }
}
function onTouchTrackEnd(e: PointerEvent) {
  if (e.pointerType !== 'touch') return;
  touches.delete(e.pointerId);
  if (touches.size < 2) pinch = null;
  if (touches.size === 0) {
    window.removeEventListener('pointermove', onTouchTrackMove, true);
    window.removeEventListener('pointerup', onTouchTrackEnd, true);
    window.removeEventListener('pointercancel', onTouchTrackEnd, true);
  }
}

// ── attach ────────────────────────────────────────────────────────────────────────────

export function attachCamera(el: HTMLElement): () => void {
  root = el;
  const wheelState = newWheelState();
  const cleanups: Array<() => void> = [];
  const on = <T extends EventTarget>(t: T, type: string, fn: (e: never) => void, opts?: AddEventListenerOptions | boolean) => {
    t.addEventListener(type, fn as EventListener, opts);
    cleanups.push(() => t.removeEventListener(type, fn as EventListener, opts));
  };

  // Wheel: non-passive so ctrl/meta+wheel can never zoom the page.
  on(el, 'wheel', (e: WheelEvent) => {
    const t = e.target as HTMLElement;
    const chord = e.ctrlKey || e.metaKey;
    // A block being edited scrolls its own text with a plain wheel.
    if (!chord && t.closest?.('[data-editing="true"] [data-block-content]')) return;
    if (t.closest?.('[data-camera-ui]') && !chord) return;
    e.preventDefault();
    useUIStore.getState().markInteraction();
    cancelCameraAnimation();
    const a = interpretWheel(e, wheelState, e.timeStamp || performance.now());
    const s = store();
    if (a.kind === 'zoom') s.setViewport(zoomAtPoint(s.viewport, s.viewport.zoom * a.factor, toCanvasPoint(e.clientX, e.clientY)));
    else s.pan(a.dx, a.dy);
  }, { passive: false });
  // Over the toolbar / panels too: the browser must not zoom the page.
  on(document, 'wheel', (e: WheelEvent) => { if ((e.ctrlKey || e.metaKey) && !el.contains(e.target as Node)) e.preventDefault(); }, { passive: false });

  // Safari pinch (gesture events). Touch pinches are handled via pointers below.
  let gStart: CanvasViewport | null = null;
  on(document, 'gesturestart', (e: Event) => { e.preventDefault(); gStart = { ...store().viewport }; cancelCameraAnimation(); });
  on(document, 'gesturechange', (e: Event & { scale: number; clientX: number; clientY: number }) => {
    e.preventDefault();
    if (!gStart || pinch) return;
    const c = toCanvasPoint(e.clientX, e.clientY);
    store().setViewport(pinchViewport(gStart, c, c, e.scale));
  });
  on(document, 'gestureend', (e: Event) => { e.preventDefault(); gStart = null; });

  // Pointer routing (capture, before nodes see it).
  on(el, 'pointerdown', (e: PointerEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-camera-ui]')) return;
    cancelCameraAnimation();

    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 1) {
        window.addEventListener('pointermove', onTouchTrackMove, true);
        window.addEventListener('pointerup', onTouchTrackEnd, true);
        window.addEventListener('pointercancel', onTouchTrackEnd, true);
      }
      if (touches.size === 2) {
        if (pan) endPan(null);
        const c = touchCenter();
        pinch = { start: { ...store().viewport }, c0: toCanvasPoint(c.x, c.y), d0: c.d };
        return;
      }
    }

    const onBlock = !!t.closest('[data-canvas-block]');
    const onEdge = !!t.closest('[data-connection-id]');
    const s = store();
    const forced = e.button === 1 || (e.button === 0 && (spaceDown || s.activeTool === 'pan'));
    if (forced) {
      // From anywhere, even over nodes: nodes never see this press.
      e.preventDefault();
      e.stopPropagation();
      beginPan(e, 0);
      return;
    }
    if (e.button !== 0 || onBlock || onEdge) return;
    // Shift + drag on empty canvas (or any plain drag in the toolbar's Marquee mode) draws a selection rectangle.
    if (e.pointerType !== 'touch' && (e.shiftKey || useUIStore.getState().marqueeMode)) {
      e.preventDefault();
      beginMarquee(e, el, e.shiftKey);
      return;
    }
    if (e.pointerType === 'touch' && touches.size > 1) return;
    beginPan(e, e.pointerType === 'touch' ? 6 : 3);
  }, true);
  on(el, 'auxclick', (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); });

  // Space = hand (useKeyboard also flips the Hand tool); track it for the press routing above.
  on(window, 'keydown', (e: KeyboardEvent) => { if (e.code === 'Space' && !isTyping(e)) spaceDown = true; }, true);
  on(window, 'keyup', (e: KeyboardEvent) => { if (e.code === 'Space') spaceDown = false; }, true);
  on(window, 'blur', () => { spaceDown = false; });

  on(window, 'keydown', (e: KeyboardEvent) => {
    if (isTyping(e)) return; // never touch keys typed into an input / textarea / contenteditable / IME
    const meta = e.metaKey || e.ctrlKey;
    if (meta && !e.altKey) {
      // Intercept browser zoom shortcuts everywhere in the app and zoom the canvas instead.
      if (e.key === '=' || e.key === '+') { e.preventDefault(); cameraActions.zoomIn(); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); cameraActions.zoomOut(); }
      else if (e.key === '0') { e.preventDefault(); cameraActions.reset(); }
      return;
    }
    if (meta || e.altKey) return;
    const s = store();

    if (e.shiftKey && e.code === 'Digit1') { e.preventDefault(); cameraActions.fitAll(); return; }
    if (e.shiftKey && e.code === 'Digit2') { e.preventDefault(); cameraActions.fitSelection(); return; }
    if (e.key === '?') { e.preventDefault(); useUIStore.getState().setHelpOpen(true); return; }

    if (e.key === 'Enter' && s.selectedBlockIds.length === 1 && !(e.target as HTMLElement | null)?.closest?.('button,[role=slider]')) {
      e.preventDefault();
      useUIStore.getState().setEditingBlock(s.selectedBlockIds[0]!);
      return;
    }

    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!arrow) return;
    if ((e.target as HTMLElement | null)?.closest?.('[role=slider]')) return;
    e.preventDefault();
    cancelCameraAnimation();
    const ids = s.selectedBlockIds.filter((id) => s.blocks[id]);
    if (ids.length) {
      const step = e.shiftKey ? 50 : 10;
      // Holding an arrow key is one undo step: keep extending the 'Nudge' snapshot while presses are < 1 s apart.
      const now = Date.now();
      if (now - lastNudgeAt > 1000) s.pushSnapshot(ids.length > 1 ? `Nudge ${ids.length} blocks` : 'Nudge block');
      lastNudgeAt = now;
      const updates: Record<string, { position: Position }> = {};
      for (const id of ids) {
        const p = s.blocks[id]!.position;
        updates[id] = { position: { x: p.x + arrow[0]! * step, y: p.y + arrow[1]! * step } };
      }
      s.applyGeometry(updates);
    } else {
      const step = e.shiftKey ? 320 : 80;
      s.pan(-arrow[0]! * step, -arrow[1]! * step); // the view moves toward the arrow
    }
  }, true);

  return () => {
    for (const c of cleanups) c();
    if (pan) endPan(null);
    touches.clear();
    pinch = null;
    cancelCameraAnimation();
    if (root === el) root = null;
  };
}
