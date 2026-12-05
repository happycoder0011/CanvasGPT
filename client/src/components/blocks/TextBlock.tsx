import React, { useCallback, useRef, useEffect, useLayoutEffect, useState } from 'react';
import { MarkdownRenderer } from './MarkdownRenderer';
import type { Block } from '@/types';

interface TextBlockProps {
  block: Block;
  onChange: (content: string) => void;
  isSelected: boolean;
  isEditing?: boolean;
}

export function TextBlock({ block, onChange, isSelected, isEditing = false }: TextBlockProps) {
  const [editing, setEditing] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dismissedRef = useRef(false);
  const wasEditingRef = useRef(false);
  const openedAtRef = useRef(0);

  // Enter edit on single-click (parent sets isEditing) or when selected+already editing.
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
    el.selectionStart = el.value.length;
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

  // Sync external content changes while not editing
  useEffect(() => {
    if (!editing && textareaRef.current) {
      textareaRef.current.value = block.content;
    }
  }, [block.content, editing]);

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
        className="w-full h-full bg-transparent text-canvas-text text-sm leading-relaxed outline-none resize-none"
        placeholder="Type markdown here... (supports **bold**, *italic*, `code`, $math$, tables, etc.)"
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
        <MarkdownRenderer content={block.content} />
      ) : (
        <p className="text-canvas-muted/50 text-sm italic">Click to edit...</p>
      )}
    </div>
  );
}
