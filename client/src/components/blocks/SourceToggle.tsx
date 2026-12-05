import React, { useState } from 'react';
import { cn } from '@/lib/utils';

/** Disclosure for the raw dictation stored on `block.source`. Hidden in the PDF. */
export function SourceToggle({ source }: { source: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-3 pb-2 shrink-0" data-source-toggle="true" onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        data-show-original="true"
        aria-expanded={open}
        aria-label={open ? 'Hide original' : 'Show original'}
        className="text-[10px] uppercase tracking-wider text-canvas-muted hover:text-canvas-text"
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }}
      >
        {open ? 'Hide original' : 'Show original'}
      </button>
      {open && (
        <p className={cn('mt-1 text-[11px] leading-relaxed text-canvas-muted/90 whitespace-pre-wrap break-words')}>
          {source}
        </p>
      )}
    </div>
  );
}
