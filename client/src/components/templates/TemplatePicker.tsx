import React from 'react';
import { TEMPLATES, type TemplateId } from '@/lib/templates';
import { cn } from '@/lib/utils';

export interface TemplatePickerProps {
  value: TemplateId;
  onChange: (id: TemplateId) => void;
  /** Compact row for dialogs; default is a 3-column grid. */
  compact?: boolean;
  className?: string;
}

export function TemplatePicker({ value, onChange, compact, className }: TemplatePickerProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Canvas template"
      data-testid="template-picker"
      className={cn(
        compact ? 'flex flex-col gap-2' : 'grid gap-3 sm:grid-cols-3',
        className,
      )}
    >
      {(Object.keys(TEMPLATES) as TemplateId[]).map((id) => {
        const t = TEMPLATES[id];
        const selected = value === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected}
            data-testid={`template-${id}`}
            onClick={() => onChange(id)}
            className={cn(
              'text-left rounded-xl border px-3 py-3 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-canvas-accent',
              selected
                ? 'border-canvas-accent bg-canvas-accent/5'
                : 'border-canvas-border bg-canvas-surface hover:border-canvas-accent/40',
            )}
          >
            <span className="block text-sm font-medium text-canvas-text">{t.name}</span>
            <span className="mt-1 block text-xs leading-relaxed text-canvas-muted">{t.blurb}</span>
          </button>
        );
      })}
    </div>
  );
}
