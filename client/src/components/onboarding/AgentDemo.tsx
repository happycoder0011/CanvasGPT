import React, { useEffect, useRef } from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { useUIStore } from '@/stores/ui.store';
import { cameraActions } from '@/lib/cameraController';

const delay = (ms: number, signal: { cancelled: boolean }) =>
  new Promise<void>((resolve) => {
    const t = window.setTimeout(() => resolve(), ms);
    const check = window.setInterval(() => {
      if (signal.cancelled) {
        clearTimeout(t);
        clearInterval(check);
        resolve();
      }
    }, 50);
    window.setTimeout(() => clearInterval(check), ms + 100);
  });

export interface AgentDemoProps {
  onComplete: () => void;
  onTypingPreview?: (text: string) => void;
}

/**
 * Canned canvas animation — no AI or network.
 * Shows one note becoming a small linked map with room for arrows.
 */
export function AgentDemo({ onComplete, onTypingPreview }: AgentDemoProps) {
  const ran = useRef(false);
  const onCompleteRef = useRef(onComplete);
  const onTypingRef = useRef(onTypingPreview);
  onCompleteRef.current = onComplete;
  onTypingRef.current = onTypingPreview;

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const signal = { cancelled: false };

    void (async () => {
      const store = () => useCanvasStore.getState();
      const highlight = (ids: string[]) => useUIStore.getState().highlight(ids);
      const type = (text: string) => onTypingRef.current?.(text);

      // Wide, readable layout so arrows aren't buried under blocks.
      const ROOT = { x: 160, y: 200 };
      const SAT = { x: 520, y: 80 };
      const SUN = { x: 520, y: 320 };
      const TIP = { x: 860, y: 200 };

      type('Weekend in Portland — food, hikes, and bookstores');
      await delay(900, signal);
      if (signal.cancelled) return;
      type('');

      const root = store().addBlock(
        'note',
        ROOT,
        '**Weekend in Portland**\n\nFood, hikes, and bookstores',
        { size: { width: 260, height: 120 } },
      );
      highlight([root]);
      cameraActions.fitAll();
      await delay(1000, signal);
      if (signal.cancelled) return;

      type('Saturday: Proud Mary coffee + Forest Park hike');
      await delay(700, signal);
      if (signal.cancelled) return;
      type('');

      const sat = store().addBlock(
        'note',
        SAT,
        '**Saturday**\nCoffee at Proud Mary\nForest Park hike',
        { size: { width: 240, height: 120 } },
      );
      store().addConnection(root, sat, { relation: 'leads-to', select: false });
      highlight([sat]);
      cameraActions.fitAll();
      await delay(1000, signal);
      if (signal.cancelled) return;

      type('Sunday: Powell\'s + food hall');
      await delay(650, signal);
      if (signal.cancelled) return;
      type('');

      const sun = store().addBlock(
        'note',
        SUN,
        '**Sunday**\nPowell\'s Books\nFood hall lunch',
        { size: { width: 240, height: 120 } },
      );
      store().addConnection(root, sun, { relation: 'leads-to', select: false });
      highlight([sun]);
      cameraActions.fitAll();
      await delay(900, signal);
      if (signal.cancelled) return;

      const tip = store().addBlock(
        'note',
        TIP,
        'The agent turns notes into a linked map',
        { size: { width: 220, height: 100 } },
      );
      store().addConnection(sat, tip, { relation: 'relates-to', select: false });
      store().addConnection(sun, tip, { relation: 'relates-to', select: false });
      highlight([tip]);
      cameraActions.fitAll();
      await delay(800, signal);

      if (!signal.cancelled) onCompleteRef.current();
    })();

    return () => {
      signal.cancelled = true;
    };
  }, []);

  return null;
}
