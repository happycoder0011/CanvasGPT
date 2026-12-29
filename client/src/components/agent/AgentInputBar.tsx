import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Mic, MicOff, CornerDownLeft, Loader2, Lock, KeyRound, Sparkles } from 'lucide-react';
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

const TEXTAREA_MAX_HEIGHT = 120;

/**
 * The one input on screen: fixed bottom-centre, never pans with the canvas.
 * Enter queues a note; Shift+Enter adds a newline. Feedback is the toast under it.
 */
export function AgentInputBar() {
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [hintIdx, setHintIdx] = useState(0);
  const busy = useUIStore((s) => s.agentBusy);
  const hideAgentInput = useUIStore((s) => s.hideAgentInput);
  const toasts = useUIStore((s) => s.toasts);
  const dismiss = useUIStore((s) => s.dismissToast);
  const toast = useUIStore((s) => s.toast);
  const templateId = useCanvasStore((s) => s.book.templateId);
  const tmpl = getTemplate(templateId);
  const exampleHints = tmpl.placeholders;
  const {
    ready, hasConfiguredProvider, offlineOk, keyRejected, rejectedLabel, activeLabel, activeModel,
    openKeySettings, setOfflineOk, sharedGemini, usingSharedGemini, freeNotesRemaining, sharedCapExhausted,
  } = useAgentReady();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { initAgentQueue(); }, []);
  useEffect(() => {
    if (value.trim() || !ready) return;
    const id = window.setInterval(() => setHintIdx((i) => (i + 1) % Math.max(exampleHints.length, 1)), 4500);
    return () => clearInterval(id);
  }, [value, ready, exampleHints.length]);
  const dictation = useDictation((text) => void submitInput(text));
  const locked = !ready;
  const listening = dictation.active;
  const freeTrialAvailable = !!sharedGemini?.available;
  const signedInForTrial = !!sharedGemini?.signedIn;
  const canSend = ready && !!value.trim() && !dictation.active;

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
    if (!submitInput(text)) return;
    setValue('');
    inputRef.current?.focus();
  };

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, TEXTAREA_MAX_HEIGHT)}px`;
  }, [value]);

  const live = listening ? `${dictation.buffer} ${dictation.interim}`.trim() : '';
  const placeholder = locked
    ? (freeTrialAvailable ? 'Sign in to try free AI, or add your own key' : 'Add an AI key to start')
    : dictation.status === 'downloading' && dictation.downloadLabel
      ? dictation.downloadLabel
      : dictation.status === 'transcribing'
        ? 'Transcribing…'
        : listening
          ? 'Listening… pause or say "next note" to add it'
          : (exampleHints[hintIdx % exampleHints.length]
            ? `Try: ${exampleHints[hintIdx % exampleHints.length]}`
            : 'Type a note, then press Enter');

  const statusTitle = locked
    ? 'Add an AI key or sign in for a free trial'
    : hasConfiguredProvider
      ? (keyRejected ? 'The last request was rejected. Check your AI key.' : `Map agent ready · ${activeLabel}${activeModel ? ` · ${activeModel}` : ''}`)
      : 'Basic mode without AI. Add a key for the full agent.';

  if (hideAgentInput) return null;

  const plainHints = tmpl.id === 'research'
    ? [
        { key: 'Enter', label: 'add note' },
        { key: 'Topic:', label: 'new topic' },
        { key: 'Scope:', label: 'research focus' },
        { key: '?', label: 'ask the map' },
      ]
    : tmpl.id === 'notes'
      ? [
          { key: 'Enter', label: 'add note' },
          { key: 'Section:', label: 'new section' },
          { key: '/summarise', label: 'overview' },
          { key: '?', label: 'ask the map' },
        ]
      : [
          { key: 'Enter', label: 'add note' },
          { key: 'Ch 1:', label: 'chapter' },
          { key: 'Quote:', label: 'keep wording' },
          { key: '?', label: 'ask the map' },
        ];

  return (
    <div
      data-testid="agent-input-bar"
      className={cn(
        'fixed left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-2 pointer-events-none',
        'bottom-0 w-[min(40rem,calc(100vw-1rem))] px-2 sm:px-0',
        'pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 sm:bottom-5 sm:pb-0 sm:w-[min(40rem,calc(100vw-2rem))]',
      )}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <NoteQueueStrip />
      <form
        className={cn(
          'pointer-events-auto w-full flex items-end gap-1.5 sm:gap-2 pl-3.5 sm:pl-4 pr-1.5 sm:pr-2 py-2.5 rounded-2xl border shadow-lg transition-[border-color,box-shadow]',
          'bg-canvas-surface/98 backdrop-blur-md border-canvas-border',
          focused && ready && 'border-canvas-accent/60 shadow-xl ring-1 ring-canvas-accent/20',
          locked && 'border-canvas-border',
          keyRejected && !locked && 'border-red-500/50 ring-1 ring-red-500/15',
          busy && ready && 'border-canvas-accent/40',
        )}
        onSubmit={(e) => { e.preventDefault(); submit(); }}
        aria-disabled={locked || undefined}
        title={statusTitle}
      >
        {locked ? (
          <Lock className="w-4 h-4 text-canvas-muted shrink-0 mb-2.5" aria-hidden />
        ) : (
          <span
            className={cn(
              'w-2 h-2 rounded-full shrink-0 mb-3',
              busy ? 'bg-canvas-accent animate-pulse' : hasConfiguredProvider ? 'bg-green-700' : 'bg-canvas-muted/50',
            )}
            title={statusTitle}
            aria-hidden
          />
        )}
        <textarea
          ref={inputRef}
          rows={1}
          title="Enter adds the note · Shift+Enter for a new line"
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
            'flex-1 bg-transparent text-sm sm:text-[0.9375rem] text-canvas-text placeholder:text-canvas-muted min-w-0 resize-none py-2 leading-5 outline-none',
            locked && 'cursor-not-allowed',
          )}
          style={{ maxHeight: TEXTAREA_MAX_HEIGHT }}
        />
        {usingSharedGemini && typeof freeNotesRemaining === 'number' ? (
          <span
            data-testid="free-gemini-remaining"
            className="hidden sm:inline text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded-md bg-canvas-accent/10 text-canvas-accent shrink-0 mb-2"
            title="Free AI notes left today"
          >
            {freeNotesRemaining} free
          </span>
        ) : null}
        {(offlineOk && !hasConfiguredProvider) || sharedCapExhausted ? (
          <span
            data-testid="agent-offline-badge"
            className="hidden sm:inline text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-md bg-canvas-border/50 text-canvas-muted shrink-0 mb-2"
          >
            Basic
          </span>
        ) : null}
        {busy && (
          <Loader2 data-testid="agent-busy" className="w-4 h-4 text-canvas-accent animate-spin shrink-0 mb-2.5" aria-label="Processing notes" />
        )}
        <button
          type="button"
          data-testid="agent-mic"
          data-state={dictation.status === 'downloading' ? 'downloading' : dictation.status === 'transcribing' ? 'transcribing' : listening ? 'listening' : 'idle'}
          aria-pressed={listening}
          aria-label={locked ? 'Add a key to use the microphone' : listening ? 'Stop dictation' : 'Dictate notes'}
          title={locked
            ? 'Add an AI key or continue without AI to dictate'
            : listening
              ? 'Stop dictation and add the note'
              : 'Dictate notes'}
          onClick={() => { if (locked) openKeySettings(); else dictation.toggle(); }}
          className={cn(
            'shrink-0 min-w-[2.5rem] min-h-[2.5rem] rounded-xl flex items-center justify-center transition-colors',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-canvas-accent',
            listening ? 'bg-red-500/20 text-red-700 animate-pulse' : 'text-canvas-muted hover:text-canvas-text hover:bg-canvas-border/35',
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
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-canvas-accent text-white text-xs sm:text-sm font-medium hover:bg-canvas-accent/90 shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-canvas-accent"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Add key
          </button>
        ) : (
          <button
            type="submit"
            data-testid="agent-send"
            aria-label="Add note (Enter)"
            title="Add note · Enter"
            disabled={!canSend}
            className={cn(
              'shrink-0 min-w-[2.5rem] min-h-[2.5rem] rounded-xl flex items-center justify-center transition-colors',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-canvas-accent',
              canSend
                ? 'bg-canvas-accent text-white hover:bg-canvas-accent/90 shadow-sm'
                : 'bg-canvas-border/40 text-canvas-muted opacity-50 cursor-not-allowed',
            )}
          >
            <CornerDownLeft className="w-4 h-4" />
          </button>
        )}
      </form>

      {focused && !locked && !listening ? (
        <p data-testid="agent-command-hints" className="pointer-events-none text-center text-[11px] sm:text-xs text-canvas-muted px-2">
          {plainHints.map((item, i) => (
            <span key={item.key}>
              {i > 0 && <span className="mx-1.5 opacity-40">·</span>}
              <kbd className="font-mono text-[10px] sm:text-[11px] text-canvas-text/80">{item.key}</kbd>
              {' '}
              <span>{item.label}</span>
            </span>
          ))}
        </p>
      ) : null}

      {locked && (
        <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 sm:gap-3">
          {freeTrialAvailable && !signedInForTrial ? (
            <button
              type="button"
              data-testid="agent-try-free"
              onClick={() => void signInForFree()}
              className="inline-flex items-center gap-1.5 rounded-full bg-canvas-accent/10 px-3 py-1.5 text-xs font-medium text-canvas-accent hover:bg-canvas-accent/15"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden />
              Sign in to try free
            </button>
          ) : null}
          <button
            type="button"
            data-testid="continue-without-ai"
            onClick={() => setOfflineOk(true)}
            className="text-xs text-canvas-muted hover:text-canvas-text hover:underline"
          >
            Continue without AI
          </button>
        </div>
      )}

      {sharedCapExhausted && (
        <p data-testid="shared-cap-message" className="pointer-events-auto text-xs text-canvas-muted text-center px-2">
          Free AI limit reached for today. Continuing in basic mode —{' '}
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
          <button type="button" data-testid="agent-fix-key" className="text-canvas-accent hover:underline" onClick={openKeySettings}>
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
            className={cn(
              'toast-in pointer-events-auto text-xs px-2.5 py-0.5 rounded-full bg-canvas-surface/90 border border-canvas-line flex items-center gap-2',
              t.tone === 'error' ? 'text-red-800' : t.tone === 'success' ? 'text-canvas-text' : 'text-canvas-muted',
            )}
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
