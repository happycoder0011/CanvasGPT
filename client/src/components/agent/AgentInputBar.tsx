import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Mic, MicOff, CornerDownLeft, Loader2, Lock, KeyRound } from 'lucide-react';
import { useUIStore } from '@/stores/ui.store';
import { useAgentReady } from '@/hooks/useAgentReady';
import { initAgentQueue, submitInput } from '@/lib/agent/runtime';
import { NoteQueueStrip } from './NoteQueueStrip';
import { useDictation } from '@/hooks/useDictation';
import { cn } from '@/lib/utils';
import { fetchCloudStatus, startGoogleSignIn } from '@/lib/cloud/api';
import { configureTurnstile, requestTurnstile } from '@/lib/cloud/turnstile';
import { getTemplate } from '@/lib/templates';
import { useCanvasStore } from '@/stores/canvas.store';

/**
 * The one input on screen: fixed bottom-centre, never pans with the canvas.
 * Enter queues a note (the box is free again at once; the agent works through the queue in order;
 * Shift+Enter adds a newline). A note can also be a chapter marker ("Ch 3: …"), "Book: Title by Author",
 * or a command ("/…", "? question", "summarise…"). Feedback is the toast line
 * under it; results land on the canvas as nodes and edges.
 *
 * The bar is locked until an AI key is configured (browser or server). A
 * "continue without AI" link opts into the weaker offline rules.
 */
export function AgentInputBar() {
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [hintIdx, setHintIdx] = useState(0);
  const busy = useUIStore((s) => s.agentBusy);
  const toasts = useUIStore((s) => s.toasts);
  const dismiss = useUIStore((s) => s.dismissToast);
  const toast = useUIStore((s) => s.toast);
  const templateId = useCanvasStore((s) => s.book.templateId);
  const tmpl = getTemplate(templateId);
  const exampleHints = tmpl.placeholders;
  const commandHints = tmpl.commandHints;
  const {
    ready, hasConfiguredProvider, offlineOk, keyRejected, rejectedLabel, activeLabel, activeModel,
    openKeySettings, setOfflineOk, sharedGemini, usingSharedGemini, freeNotesRemaining, sharedCapExhausted,
  } = useAgentReady();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { initAgentQueue(); }, []);
  useEffect(() => {
    if (value.trim() || !ready) return;
    const id = window.setInterval(() => setHintIdx((i) => (i + 1) % Math.max(exampleHints.length, 1)), 5000);
    return () => clearInterval(id);
  }, [value, ready, exampleHints.length]);
  const dictation = useDictation((text) => void submitInput(text));
  const locked = !ready;
  const listening = dictation.active;
  const freeTrialAvailable = !!sharedGemini?.available;
  const signedInForTrial = !!sharedGemini?.signedIn;

  const signInForFree = async () => {
    try {
      const status = await fetchCloudStatus();
      configureTurnstile({ siteKey: status.turnstileSiteKey, required: status.turnstileRequired });
      if (!status.oauthConfigured) {
        toast('Google sign-in is not configured yet.', 'info');
        return;
      }
      if (status.turnstileRequired) {
        const token = await requestTurnstile('signin');
        await startGoogleSignIn(token);
        return;
      }
      await startGoogleSignIn();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Sign-in failed', 'error');
    }
  };

  const submit = () => {
    if (!ready) return;
    if (dictation.active) {
      void dictation.stop({ commit: true });
      return;
    }
    const text = value.trim();
    if (!text) return;
    // Enqueue and hand the box straight back so the next note can be typed at once.
    if (!submitInput(text)) return;
    setValue('');
    inputRef.current?.focus();
  };

  // Grow with the text (Shift+Enter adds lines), up to a few lines.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [value]);

  const live = listening ? `${dictation.buffer} ${dictation.interim}`.trim() : '';
  const placeholder = locked
    ? (freeTrialAvailable ? 'Sign in to try free Gemini, or add your own key' : 'Add an AI key to start')
    : dictation.status === 'downloading' && dictation.downloadLabel
      ? dictation.downloadLabel
      : dictation.status === 'transcribing'
        ? 'transcribing…'
        : listening
          ? 'Listening… pause or say "next note" to add it'
          : (exampleHints[hintIdx % exampleHints.length] || `Type a note or /command · Enter to queue`);

  const statusTitle = locked
    ? 'Add an AI key or sign in for free Gemini'
    : hasConfiguredProvider
      ? (keyRejected ? 'The last request was rejected. Check your AI key.' : `Map agent ready · ${activeLabel}${activeModel ? ` · ${activeModel}` : ''}`)
      : 'Offline mode (rules only). Add an AI key for the full agent.';

  return (
    <div
      data-testid="agent-input-bar"
      className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 w-[min(640px,calc(100vw-2rem))] flex flex-col items-center gap-1.5 pointer-events-none max-sm:bottom-[max(1rem,env(safe-area-inset-bottom))]"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <NoteQueueStrip />
      <form
        className={cn(
          'pointer-events-auto w-full flex items-end gap-2 pl-4 pr-2 py-2 rounded-xl border shadow-md transition-[border-color,box-shadow]',
          'bg-canvas-surface/95 backdrop-blur-sm border-canvas-border focus-within:border-canvas-accent/70 focus-within:shadow-lg',
          locked && 'focus-within:border-canvas-border focus-within:shadow-md',
          keyRejected && 'border-red-500/50',
          busy && 'border-canvas-accent/40',
        )}
        onSubmit={(e) => { e.preventDefault(); submit(); }}
        aria-disabled={locked || undefined}
        title={statusTitle}
      >
        {locked ? (
          <Lock className="w-3.5 h-3.5 text-canvas-muted shrink-0 mb-2" aria-hidden />
        ) : (
          <span
            className={cn('w-1.5 h-1.5 rounded-full shrink-0 mb-2.5', hasConfiguredProvider ? 'bg-green-700' : 'bg-canvas-muted/50')}
            title={statusTitle}
          />
        )}
        <textarea
          ref={inputRef}
          rows={1}
          title="Enter queues the note · Shift+Enter adds a new line"
          data-testid="agent-input"
          aria-label="Add a note or ask the agent"
          aria-disabled={locked}
          disabled={locked}
          value={locked ? '' : (listening ? live : value)}
          readOnly={listening}
          onChange={(e) => setValue(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            e.stopPropagation();
            // Enter enqueues. While dictating, that commits the note into the same queue.
            // Shift+Enter stays a newline in the textarea.
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
              return;
            }
            if (e.key === 'Escape') {
              if (listening) void dictation.stop({ commit: false }).then((leftover) => { if (leftover) setValue(leftover); });
              inputRef.current?.blur();
            }
          }}
          placeholder={placeholder}
          className={cn(
            'flex-1 bg-transparent text-sm text-canvas-text placeholder:text-canvas-muted min-w-0 resize-none py-1.5 leading-5 max-h-36 outline-none',
            locked && 'cursor-not-allowed placeholder:text-canvas-muted',
          )}
        />
        {usingSharedGemini && typeof freeNotesRemaining === 'number' ? (
          <span
            data-testid="free-gemini-remaining"
            className="text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded bg-canvas-accent/10 text-canvas-accent shrink-0 mb-1"
            title="Free Gemini notes left today"
          >
            {freeNotesRemaining} free
          </span>
        ) : null}
        {(offlineOk && !hasConfiguredProvider) || sharedCapExhausted ? (
          <span
            data-testid="agent-offline-badge"
            className="text-xs font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-canvas-border/40 text-canvas-muted shrink-0 mb-1"
          >
            Offline mode
          </span>
        ) : null}
        {((offlineOk && !hasConfiguredProvider) || sharedCapExhausted) && (
          <button
            type="button"
            data-testid="agent-add-key-link"
            onClick={openKeySettings}
            className="text-xs text-canvas-accent hover:underline shrink-0 mb-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-canvas-accent rounded"
            title="Open settings to add an AI key"
          >
            Add key
          </button>
        )}
        {busy && <Loader2 data-testid="agent-busy" className="w-4 h-4 text-canvas-accent animate-spin shrink-0 mb-2" aria-label="Processing notes" />}
        <button
          type="button"
          data-testid="agent-mic"
          data-state={dictation.status === 'downloading' ? 'downloading' : dictation.status === 'transcribing' ? 'transcribing' : listening ? 'listening' : 'idle'}
          aria-pressed={listening}
          aria-label={locked ? 'Add a key to use the microphone' : listening ? 'Stop dictation' : 'Dictate notes'}
          title={locked
            ? 'Add an AI key or continue without AI to dictate. Mic never uses the shared Gemini key.'
            : listening
              ? 'Stop dictation and add the note'
              : 'Dictate notes (on-device or your Whisper key — never the shared Gemini key)'}
          onClick={() => { if (locked) openKeySettings(); else dictation.toggle(); }}
          className={cn(
            'p-2.5 rounded-xl transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-canvas-accent',
            listening ? 'bg-red-500/20 text-red-700 animate-pulse' : 'text-canvas-muted hover:text-canvas-text hover:bg-canvas-border/30',
            locked && 'opacity-60',
          )}
        >
          {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
        </button>
        {locked ? (
          <button
            type="button"
            data-testid="agent-add-key"
            aria-label="Add key"
            title="Open settings to add an AI key"
            onClick={openKeySettings}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-canvas-accent text-white text-xs font-medium hover:bg-canvas-accent/90 shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-canvas-accent"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Add key
          </button>
        ) : (
          <button
            type="submit"
            aria-label="Queue note (Enter)"
            title="Queue note · Enter"
            disabled={!value.trim() || dictation.active}
            className="p-2.5 rounded-xl text-canvas-muted hover:text-canvas-text hover:bg-canvas-border/30 disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-canvas-accent"
          >
            <CornerDownLeft className="w-4 h-4" />
          </button>
        )}
      </form>
      {focused && !locked && !listening ? (
        <p data-testid="agent-command-hints" className="pointer-events-none text-[10px] text-canvas-muted tracking-wide">
          {commandHints}
        </p>
      ) : null}
      {locked && (
        <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          {freeTrialAvailable && !signedInForTrial ? (
            <button
              type="button"
              data-testid="agent-try-free"
              onClick={() => void signInForFree()}
              className="text-xs text-canvas-accent hover:underline font-medium"
            >
              Sign in to try free
            </button>
          ) : null}
          <button
            type="button"
            data-testid="continue-without-ai"
            onClick={() => setOfflineOk(true)}
            className="text-xs text-canvas-muted hover:text-canvas-text hover:underline"
          >
            continue without AI
          </button>
        </div>
      )}
      {sharedCapExhausted && (
        <p data-testid="shared-cap-message" className="pointer-events-auto text-xs text-canvas-muted text-center px-2">
          Free Gemini limit reached for today. Continuing offline —{' '}
          <button type="button" className="text-canvas-accent hover:underline" onClick={openKeySettings}>add your own key</button>
          {' '}for full AI.
        </p>
      )}
      {keyRejected && (
        <div
          data-testid="agent-key-error"
          role="alert"
          className="pointer-events-auto text-xs px-2.5 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-800 flex items-center gap-2"
        >
          {rejectedLabel} key was rejected
          <button
            type="button"
            data-testid="agent-fix-key"
            className="text-canvas-accent hover:underline"
            onClick={openKeySettings}
          >
            Fix key
          </button>
        </div>
      )}
      <div className="h-5 flex flex-col items-center" aria-live="polite" data-testid="agent-status">
        {dictation.downloadLabel && !dictation.error && (
          <span data-testid="agent-mic-progress" className="text-xs text-canvas-muted">{dictation.downloadLabel}</span>
        )}
        {dictation.error?.message && (
          <span data-testid="agent-mic-error" className="text-xs text-red-700 flex items-center gap-2">
            {dictation.error.message}
            {dictation.error.offerAddKey && (
              <button type="button" data-testid="voice-add-key" className="text-canvas-accent hover:underline" onClick={dictation.openVoiceSettings}>
                Add key
              </button>
            )}
          </span>
        )}
        {toasts.slice(-1).map((t) => (
          <span
            key={t.id}
            className={cn('toast-in pointer-events-auto text-xs px-2.5 py-0.5 rounded-full bg-canvas-surface/80 border border-canvas-line flex items-center gap-2',
              t.tone === 'error' ? 'text-red-800' : t.tone === 'success' ? 'text-canvas-text' : 'text-canvas-muted')}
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
