import React, { useRef, useState } from 'react';
import { Mic, MicOff, CornerDownLeft, Loader2 } from 'lucide-react';
import { useUIStore } from '@/stores/ui.store';
import { useSettingsStore } from '@/stores/settings.store';
import { submitInput } from '@/lib/agent/runtime';
import { speechSupported, useDictation } from '@/hooks/useDictation';
import { cn } from '@/lib/utils';

/**
 * The one input on screen: fixed bottom-centre, never pans with the canvas.
 * Enter submits a note, chapter marker ("Ch 3: …"), "Book: Title by Author",
 * or a command ("/…", "? question", "summarise…"). Feedback is the toast line
 * under it; results land on the canvas as nodes and edges.
 */
export function AgentInputBar() {
  const [value, setValue] = useState('');
  const busy = useUIStore((s) => s.agentBusy);
  const toasts = useUIStore((s) => s.toasts);
  const dismiss = useUIStore((s) => s.dismissToast);
  const online = useSettingsStore((s) => !!s.xaiKey);
  const inputRef = useRef<HTMLInputElement>(null);
  const dictation = useDictation((text) => void submitInput(text));
  const canDictate = speechSupported();

  const submit = () => {
    const text = value.trim();
    if (!text) return;
    setValue('');
    void submitInput(text);
  };

  const live = dictation.active ? `${dictation.buffer} ${dictation.interim}`.trim() : '';

  return (
    <div
      data-testid="agent-input-bar"
      className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 w-[min(640px,calc(100vw-2rem))] flex flex-col items-center gap-1.5 pointer-events-none"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <form
        className={cn(
          'pointer-events-auto w-full flex items-center gap-2 pl-4 pr-2 py-2 rounded-2xl border shadow-2xl backdrop-blur-md transition-colors',
          'bg-canvas-surface/95 border-canvas-border focus-within:border-canvas-accent/60',
        )}
        onSubmit={(e) => { e.preventDefault(); submit(); }}
      >
        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', online ? 'bg-green-400' : 'bg-canvas-muted/50')} title={online ? 'Grok agent' : 'Offline rules (add an xAI key in Settings)'} />
        <input
          ref={inputRef}
          data-testid="agent-input"
          aria-label="Add a note or ask the agent"
          value={dictation.active ? live : value}
          readOnly={dictation.active}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') inputRef.current?.blur();
          }}
          placeholder={dictation.active ? 'Listening… pause or say "next note" to add it' : 'Type a note, "Ch 3: …", or /command… Enter to add'}
          className="flex-1 bg-transparent outline-none text-sm text-canvas-text placeholder:text-canvas-muted/50 min-w-0"
        />
        {busy && <Loader2 data-testid="agent-busy" className="w-4 h-4 text-canvas-accent animate-spin shrink-0" />}
        {canDictate && (
          <button
            type="button"
            aria-label={dictation.active ? 'Stop dictation' : 'Dictate notes'}
            title={dictation.active ? 'Stop dictation' : 'Dictate (session mode)'}
            onClick={dictation.toggle}
            className={cn('p-2 rounded-xl transition-colors', dictation.active ? 'bg-red-500/20 text-red-400 animate-pulse' : 'text-canvas-muted hover:text-canvas-text hover:bg-canvas-border/30')}
          >
            {dictation.active ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        )}
        <button
          type="submit"
          aria-label="Add"
          disabled={!value.trim() || dictation.active}
          className="p-2 rounded-xl text-canvas-muted hover:text-canvas-text hover:bg-canvas-border/30 disabled:opacity-30"
        >
          <CornerDownLeft className="w-4 h-4" />
        </button>
      </form>
      <div className="h-5 flex flex-col items-center" aria-live="polite" data-testid="agent-status">
        {dictation.error && <span className="text-[11px] text-red-400">Mic: {dictation.error}</span>}
        {toasts.slice(-1).map((t) => (
          <span
            key={t.id}
            className={cn('toast-in pointer-events-auto text-[11px] px-2.5 py-0.5 rounded-full bg-canvas-surface/80 border border-canvas-border/50 flex items-center gap-2',
              t.tone === 'error' ? 'text-red-300' : t.tone === 'success' ? 'text-canvas-text' : 'text-canvas-muted')}
          >
            {t.text}
            {t.action && (
              <button type="button" data-testid="toast-action" className="text-canvas-accent hover:underline" onClick={() => { t.action!.run(); dismiss(t.id); }}>
                {t.action.label}
              </button>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}
