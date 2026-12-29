import React from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface CloseButtonProps {
  onClick: () => void;
  /** Accessible name; defaults to "Close". */
  label?: string;
  testId?: string;
  className?: string;
}

/** Consistent top-right dismiss control for dialogs, panels, and popovers. */
export function CloseButton({
  onClick,
  label = 'Close',
  testId,
  className,
}: CloseButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      data-testid={testId}
      onClick={onClick}
      className={cn('btn-close', className)}
    >
      <X className="h-4 w-4" aria-hidden strokeWidth={2} />
    </button>
  );
}
