import React, { useCallback, useRef, useEffect, useLayoutEffect, useState } from 'react';
import { MarkdownRenderer } from './MarkdownRenderer';
import type { Block } from '@/types';

interface NoteBlockProps {
  block: Block;
  onChange: (content: string) => void;
  isSelected: boolean;
  isEditing?: boolean;
}

export function NoteBlock({ block, onChange, isSelected, isEditing = false }: NoteBlockProps) {
  const [editing, setEditing] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dismissedRef = useRef(false);
  const wasEditingRef = useRef(false);
  const openedAtRef = useRef(0);

  useLayoutEffect(() => {
    // The parent (ui store) owns edit mode: when it leaves edit mode (Esc, click away), close the editor too.
    const left = wasEditingRef.current && !isEditing;
    wasEditingRef.current = isEditing;
    if (left) { setEditing(false); return; }
    if (!isSelected) {
      dismissedRef.current = false;
      setEditing(false);
      return;
    }
    if (!isEditing) dismissedRef.current = false;
    if (isEditing && !dismissedRef.current) {
      openedAtRef.current = Date.now();
      setEditing(true);
    }
  }, [isEditing, isSelected]);

  useLayoutEffect(() => {
    if (!editing || !textareaRef.current) return;
    const el = textareaRef.current;
    const focus = () => {
      el.focus();
      if (document.activeElement !== el) el.focus();
    };
    el.value = block.content;
    focus();
    const raf = requestAnimationFrame(focus);
    const t0 = window.setTimeout(focus, 0);
    const t1 = window.setTimeout(focus, 50);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t0);
      window.clearTimeout(t1);
    };
  }, [editing]);

  const handleStartEdit = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    dismissedRef.current = false;
    openedAtRef.current = Date.now();
    setEditing(true);
  }, []);

  const handleBlur = useCallback(() => {
    // The pointerdown that opened the editor remounts a textarea, and the
    // leftover click would otherwise blur it immediately and drop us back
    // into preview — after which Backspace deletes the whole block.
    if (Date.now() - openedAtRef.current < 400) return;
    setEditing(false);
  }, []);

  const handleChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    onChange(e.target.value);
  }, [onChange]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      dismissedRef.current = true;
      setEditing(false);
    }
  }, []);

  if (editing) {
    return (
      <textarea
        ref={textareaRef}
        defaultValue={block.content}
        onChange={handleChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        className="w-full h-full bg-amber-50 text-canvas-text text-sm leading-relaxed p-1 outline-none resize-none rounded"
        placeholder="Quick note..."
        spellCheck={false}
      />
    );
  }

  return (
    <div
      onPointerDown={(e) => {
        // Prevent the leftover click from blurring the textarea we are about to mount.
        e.preventDefault();
        handleStartEdit(e);
      }}
      onClick={handleStartEdit}
      onDoubleClick={handleStartEdit}
      className="w-full h-full cursor-text"
    >
      {block.content ? (
        <MarkdownRenderer
          content={block.content}
          className="[&_p]:text-canvas-text [&_h1]:text-canvas-text [&_h2]:text-canvas-text [&_h3]:text-canvas-text [&_li]:text-canvas-text"
        />
      ) : (
        <p className="text-canvas-muted/70 text-sm italic">Click to edit...</p>
      )}
    </div>
  );
}
