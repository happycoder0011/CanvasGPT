import React, { useCallback } from 'react';
import { useUIStore } from '@/stores/ui.store';
import { CloseButton } from '@/components/ui/CloseButton';
import { useDialogEscape } from '@/hooks/useDialogEscape';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl';

interface Row { keys: string; does: string }
export const HELP_SECTIONS: { title: string; testId: string; rows: Row[] }[] = [
  {
    title: 'Navigation',
    testId: 'help-navigation',
    rows: [
      { keys: 'Two-finger scroll', does: 'Pan (trackpad)' },
      { keys: `Pinch  ·  ${MOD} + scroll`, does: 'Zoom around the cursor' },
      { keys: 'Mouse wheel', does: 'Zoom around the cursor' },
      { keys: 'Shift + mouse wheel', does: 'Pan sideways' },
      { keys: 'Drag empty canvas', does: 'Pan' },
      { keys: 'Space + drag  ·  middle-drag', does: 'Pan from anywhere, even over a note' },
      { keys: `${MOD} +  ·  ${MOD} −  ·  ${MOD} 0`, does: 'Zoom in · out · reset to 100%' },
      { keys: 'Shift 1  ·  Shift 2', does: 'Fit everything · zoom to selection' },
      { keys: 'Arrow keys', does: 'Pan (or nudge the selected note; Shift = bigger steps)' },
      { keys: 'Touch', does: 'One finger pans · pinch zooms · long-press a note to drag it' },
    ],
  },
  {
    title: 'Notes',
    testId: 'help-notes',
    rows: [
      { keys: 'Drag a note', does: 'Move it (from anywhere except its controls)' },
      { keys: 'Click', does: 'Select' },
      { keys: 'Double-click  ·  Enter', does: 'Edit (text cursor)' },
      { keys: 'Esc  ·  click outside', does: 'Stop editing' },
      { keys: `${MOD} .`, does: 'Collapse / expand' },
      { keys: 'Delete', does: 'Remove the selection' },
    ],
  },
  {
    title: 'Selecting several',
    testId: 'help-selection',
    rows: [
      { keys: `Shift-click  ·  ${MOD}-click`, does: 'Add / remove a note from the selection' },
      { keys: 'Shift + drag on empty canvas', does: 'Draw a selection rectangle (Shift adds to the selection)' },
      { keys: 'M  ·  Toolbar ▭ Marquee', does: 'Toggle marquee mode — plain drag on empty canvas selects instead of panning' },
      { keys: 'Drag any selected note', does: 'Move the whole group (one undo step)' },
      { keys: `${MOD} A  ·  Esc`, does: 'Select all · clear the selection' },
      { keys: 'Delete', does: 'Remove the selection' },
      { keys: `${MOD} Z`, does: 'Undo the last canvas change' },
      { keys: `${MOD} Shift Z  ·  Ctrl Y`, does: 'Redo' },
    ],
  },
  {
    title: 'Tools',
    testId: 'help-tools',
    rows: [
      { keys: 'V · Space · T · C · N · D · B · P · L', does: 'Select · Pan · Text · Code · Note · Diagram · Table · Draw · Connect' },
      { keys: 'Shift A', does: 'Auto-layout connected blocks' },
      { keys: `${MOD} K`, does: 'Quick switcher / AI on the selection' },
      { keys: `${MOD} S`, does: 'Export this canvas' },
      { keys: `${MOD} Shift I`, does: 'Import .canvasgpt.json' },
      { keys: ',', does: 'Settings (AI provider and keys)' },
      { keys: '?', does: 'This help' },
    ],
  },
];

export function ShortcutsHelp() {
  const open = useUIStore((s) => s.helpOpen);
  const setOpen = useUIStore((s) => s.setHelpOpen);
  const close = useCallback(() => setOpen(false), [setOpen]);
  useDialogEscape(open, close);

  if (!open) return null;
  return (
    <div
      data-testid="help-dialog"
      data-camera-ui="true"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      onPointerDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) close(); }}
      onWheel={(e) => e.stopPropagation()}
    >
      <div role="dialog" aria-modal="true" aria-label="Keyboard and navigation help" className="w-[min(640px,92vw)] max-h-[85vh] overflow-auto rounded-2xl bg-canvas-surface border border-canvas-border shadow-chat p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 className="text-sm font-semibold text-canvas-text">Keyboard &amp; navigation</h2>
          <CloseButton onClick={close} label="Close help" />
        </div>
        {HELP_SECTIONS.map((sec) => (
          <section key={sec.title} data-testid={sec.testId} className="mb-4 last:mb-0">
            <h3 className="text-xs uppercase tracking-wider text-canvas-muted mb-1.5">{sec.title}</h3>
            <dl className="grid grid-cols-[minmax(0,15rem)_1fr] gap-x-4 gap-y-1 text-xs">
              {sec.rows.map((r) => (
                <React.Fragment key={r.keys}>
                  <dt className="font-mono text-canvas-text/90">{r.keys}</dt>
                  <dd className="text-canvas-muted">{r.does}</dd>
                </React.Fragment>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}