import React, { useEffect, useRef } from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { useUIStore } from '@/stores/ui.store';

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

/** Canned canvas animation — no AI or network. */
export function AgentDemo({ onComplete, onTypingPreview }: AgentDemoProps) {
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const signal = { cancelled: false };

    void (async () => {
      const store = () => useCanvasStore.getState();
      const highlight = (ids: string[]) => useUIStore.getState().highlight(ids);

      onTypingPreview?.('Weekend in Portland — food, hikes, and bookstores');
      await delay(900, signal);
      if (signal.cancelled) return;
      onTypingPreview?.('');

      const root = store().addBlock('note', { x: 80, y: 120 }, '**Weekend in Portland**');
      highlight([root]);
      await delay(1100, signal);
      if (signal.cancelled) return;

      onTypingPreview?.('Saturday: Proud Mary coffee + Forest Park hike');
      await delay(700, signal);
      if (signal.cancelled) return;
      onTypingPreview?.('');

      const sat = store().addBlock('note', { x: 380, y: 80 }, 'Saturday: coffee + **Forest Park** hike');
      store().addConnection(root, sat);
      highlight([sat]);
      await delay(1000, signal);
      if (signal.cancelled) return;

      onTypingPreview?.('Sunday: Powell\'s + food hall');
      await delay(650, signal);
      if (signal.cancelled) return;
      onTypingPreview?.('');

      const sun = store().addBlock('note', { x: 360, y: 280 }, 'Sunday: **Powell\'s** + food hall');
      store().addConnection(root, sun);
      highlight([sun]);
      await delay(900, signal);
      if (signal.cancelled) return;

      const links = store().addBlock('note', { x: 80, y: 300 }, 'Link ideas with the agent — or press **L** to connect blocks manually');
      store().addConnection(root, links);
      highlight([links]);
      await delay(700, signal);

      if (!signal.cancelled) onComplete();
    })();

    return () => {
      signal.cancelled = true;
    };
  }, [onComplete, onTypingPreview]);

  return null;
}