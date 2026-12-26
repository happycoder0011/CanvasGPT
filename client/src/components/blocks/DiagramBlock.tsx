import React, { useCallback, useRef, useEffect, useLayoutEffect, useState } from 'react';
import type { Block } from '@/types';

interface DiagramBlockProps {
  block: Block;
  onChange: (content: string) => void;
  isSelected: boolean;
  isEditing?: boolean;
}

// mermaid is ~0.5 MB: load it on first use, initialise once, and cache rendered SVGs by source
// so scrolling a diagram back into view (or an undo) doesn't re-run the layout engine.
type Mermaid = typeof import('mermaid').default;
let mermaidPromise: Promise<Mermaid> | null = null;
function loadMermaid(): Promise<Mermaid> {
  mermaidPromise ??= import('mermaid').then((m) => {
    m.default.initialize({
      startOnLoad: false,
      theme: 'neutral',
      themeVariables: {
        primaryColor: '#efeae0',
        primaryTextColor: '#1c1917',
        primaryBorderColor: '#ddd6c8',
        lineColor: '#6f675c',
        secondaryColor: '#f4f1ea',
        tertiaryColor: '#fbf9f4',
        fontFamily: 'ui-monospace, monospace',
        fontSize: '12px',
      },
    });
    return m.default;
  });
  return mermaidPromise;
}

const SVG_CACHE_MAX = 200;
const svgCache = new Map<string, string>();
function cacheSvg(src: string, svg: string) {
  svgCache.set(src, svg);
  if (svgCache.size > SVG_CACHE_MAX) svgCache.delete(svgCache.keys().next().value as string);
}

let renderCounter = 0;


/** Make mermaid's SVG scale to the block instead of forcing its natural pixel size. */
function fitSvg(svg: string): string {
  return svg.replace(/<svg([^>]*)>/, (_m, attrs: string) => {
    let a = String(attrs);
    if (!/viewBox\s*=/.test(a)) {
      const w = /width="([\d.]+)"/.exec(a)?.[1];
      const h = /height="([\d.]+)"/.exec(a)?.[1];
      if (w && h) a += ` viewBox="0 0 ${w} ${h}"`;
    }
    a = a.replace(/\bwidth="[^"]*"/, 'width="100%"').replace(/\bheight="[^"]*"/, 'height="100%"');
    if (!/\bwidth=/.test(a)) a += ' width="100%"';
    if (!/\bheight=/.test(a)) a += ' height="100%"';
    if (!/preserveAspectRatio\s*=/.test(a)) a += ' preserveAspectRatio="xMidYMid meet"';
    return `<svg${a}>`;
  });
}

export function DiagramBlock({ block, onChange, isSelected, isEditing = false }: DiagramBlockProps) {
  const [editing, setEditing] = useState(false);
  const dismissedRef = useRef(false);
  const wasEditingRef = useRef(false);
  const source = block.content.trim();
  const [svg, setSvg] = useState<string>(() => svgCache.get(source) ?? '');
  const [error, setError] = useState<string>('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // A click on the preview (parent edit mode) opens the source editor; Esc / deselect closes it.
  useLayoutEffect(() => {
    // The parent (ui store) owns edit mode: when it leaves edit mode (Esc, click away), close the editor too.
    const left = wasEditingRef.current && !isEditing;
    wasEditingRef.current = isEditing;
    if (left) { setEditing(false); return; }
    if (!isSelected) { dismissedRef.current = false; setEditing(false); return; }
    if (!isEditing) dismissedRef.current = false;
    if (isEditing && !dismissedRef.current) setEditing(true);
  }, [isEditing, isSelected]);

  // Render mermaid diagram (not on size changes: the SVG scales with its box)
  useEffect(() => {
    if (editing || !source) {
      setSvg('');
      setError('');
      return;
    }
    const cached = svgCache.get(source);
    if (cached) { setSvg(cached); setError(''); return; }

    let cancelled = false;

    async function render() {
      try {
        const mermaid = await loadMermaid();
        const id = `mermaid-${block.id}-${++renderCounter}`;
        const { svg: result } = await mermaid.render(id, source);
        const fitted = fitSvg(result);
        cacheSvg(source, fitted);
        if (!cancelled) {
          setSvg(fitted);
          setError('');
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Invalid diagram syntax');
          setSvg('');
        }
      }
    }

    render();
    return () => { cancelled = true; };
  }, [source, block.id, editing]);

  useEffect(() => {
    if (editing && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.value = block.content;
    }
  }, [editing]);

  const handleDoubleClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setEditing(true);
  }, []);

  const handleBlur = useCallback(() => {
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
      <div className="w-full h-full flex flex-col">
        <div className="px-2 py-1 border-b border-canvas-border/30 shrink-0">
          <span className="text-[10px] font-mono text-canvas-muted uppercase">editing diagram</span>
        </div>
        <textarea
          ref={textareaRef}
          defaultValue={block.content}
          onChange={handleChange}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          className="flex-1 w-full bg-transparent text-canvas-text font-mono text-xs leading-relaxed p-2 outline-none resize-none"
          placeholder={"graph TD\n  A --> B\n  B --> C"}
          spellCheck={false}
        />
      </div>
    );
  }

  return (
    <div
      onDoubleClick={handleDoubleClick}
      className="w-full h-full flex flex-col cursor-pointer"
    >
      {svg ? (
        <div
          className="flex-1 flex items-center justify-center overflow-auto p-2 [&_svg]:max-w-full [&_svg]:max-h-full"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : error ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 p-4">
          <p className="text-red-400 text-xs text-center">{error}</p>
          <p className="text-canvas-muted/50 text-[10px]">Double-click to edit</p>
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center">
          <p className="text-canvas-muted/50 text-sm italic">Double-click to add diagram...</p>
        </div>
      )}
    </div>
  );
}
