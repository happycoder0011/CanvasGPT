import React, { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

const HOVER_DELAY_MS = 400;

export type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

export interface TooltipProps {
  label: string;
  shortcut?: string;
  side?: TooltipSide;
  children: React.ReactElement;
}

function mergeRefs<T>(...refs: (React.Ref<T> | undefined)[]) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (!ref) continue;
      if (typeof ref === 'function') ref(node);
      else (ref as React.MutableRefObject<T | null>).current = node;
    }
  };
}

function positionFor(side: TooltipSide, rect: DOMRect, gap: number) {
  switch (side) {
    case 'bottom':
      return { top: rect.bottom + gap, left: rect.left + rect.width / 2, transform: 'translate(-50%, 0)' };
    case 'left':
      return { top: rect.top + rect.height / 2, left: rect.left - gap, transform: 'translate(-100%, -50%)' };
    case 'right':
      return { top: rect.top + rect.height / 2, left: rect.right + gap, transform: 'translate(0, -50%)' };
    case 'top':
    default:
      return { top: rect.top - gap, left: rect.left + rect.width / 2, transform: 'translate(-50%, -100%)' };
  }
}

/** Prefer the requested side, but flip when the tooltip would clip the viewport. */
function fitSide(preferred: TooltipSide, rect: DOMRect, tipH = 28, tipW = 160, gap = 6): TooltipSide {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1400;
  if (preferred === 'top' && rect.top < tipH + gap + 4) return 'bottom';
  if (preferred === 'bottom' && rect.bottom + tipH + gap > vh - 4) return 'top';
  if (preferred === 'left' && rect.left < tipW + gap + 4) return 'right';
  if (preferred === 'right' && rect.right + tipW + gap > vw - 4) return 'left';
  return preferred;
}

/** Styled tooltip on hover (delayed) and keyboard focus (immediate). */
export function Tooltip({ label, shortcut, side = 'top', children }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<React.CSSProperties>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLElement | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tipId = useId();

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pos = positionFor(fitSide(side, rect), rect, 6);
    setStyle({ top: pos.top, left: pos.left, transform: pos.transform });
  }, [side]);

  const show = useCallback(
    (immediate: boolean) => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
      if (immediate) {
        setOpen(true);
        requestAnimationFrame(updatePosition);
      } else {
        hoverTimer.current = setTimeout(() => {
          setOpen(true);
          updatePosition();
        }, HOVER_DELAY_MS);
      }
    },
    [updatePosition],
  );

  const hide = useCallback(() => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    setOpen(false);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const onMove = () => updatePosition();
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open, updatePosition]);

  const child = React.Children.only(children);
  const childRef = (child as React.ReactElement & { ref?: React.Ref<HTMLElement> }).ref;

  const trigger = React.cloneElement(child, {
    ref: mergeRefs<HTMLElement>(childRef, (node) => { triggerRef.current = node; }),
    'aria-describedby': open ? tipId : undefined,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      (child.props as { onMouseEnter?: (e: React.MouseEvent<HTMLElement>) => void }).onMouseEnter?.(e);
      show(false);
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      (child.props as { onMouseLeave?: (e: React.MouseEvent<HTMLElement>) => void }).onMouseLeave?.(e);
      hide();
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      (child.props as { onFocus?: (e: React.FocusEvent<HTMLElement>) => void }).onFocus?.(e);
      show(true);
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      (child.props as { onBlur?: (e: React.FocusEvent<HTMLElement>) => void }).onBlur?.(e);
      hide();
    },
  } as Record<string, unknown>);

  const portal =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            id={tipId}
            role="tooltip"
            data-testid="tooltip"
            className={cn(
              'fixed z-[200] pointer-events-none max-w-xs text-xs rounded-md px-2 py-1',
              'bg-canvas-text text-canvas-bg shadow-md whitespace-nowrap',
            )}
            style={style}
          >
            <span>{label}</span>
            {shortcut ? (
              <kbd className="ml-1.5 font-mono text-[10px] text-canvas-bg/70 not-italic">{shortcut}</kbd>
            ) : null}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      {trigger}
      {portal}
    </>
  );
}

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  shortcut?: string;
  side?: TooltipSide;
}

/** Icon-only toolbar control with tooltip and accessible name. */
export function IconButton({ label, shortcut, side, className, children, type = 'button', ...props }: IconButtonProps) {
  return (
    <Tooltip label={label} shortcut={shortcut} side={side}>
      <button type={type} aria-label={label} className={cn('btn-icon', className)} {...props}>
        {children}
      </button>
    </Tooltip>
  );
}