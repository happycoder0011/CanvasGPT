import React, { useState } from 'react';
import { submitFeedback } from '@/lib/cloud/api';
import { track } from '@/lib/analytics';
import { useUIStore } from '@/stores/ui.store';

export interface EarlyAccessFeedbackProps {
  compact?: boolean;
}

export function EarlyAccessFeedback({ compact }: EarlyAccessFeedbackProps) {
  const toast = useUIStore((s) => s.toast);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async () => {
    const text = message.trim();
    if (!text) {
      toast('Write a short note about what works or what to improve.', 'info');
      return;
    }
    setBusy(true);
    try {
      const res = await submitFeedback(text);
      if (!res.ok) {
        toast(res.error, 'error');
        return;
      }
      track('feedback_submitted');
      toast('Thanks — feedback saved.', 'success');
      setMessage('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not send feedback', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="early-access-feedback-panel"
      className={compact
        ? 'mt-3 rounded-lg border border-canvas-border/60 bg-canvas-bg/40 p-3 text-left w-full'
        : 'mt-4 rounded-lg border border-canvas-border bg-canvas-bg/40 p-3'}
      onClick={(e) => e.stopPropagation()}
    >
      <p className="text-xs font-medium text-canvas-text">Early access feedback</p>
      <p className="mt-1 text-xs text-canvas-muted">
        Short notes help shape Cloud Sync. No canvas content is sent.
      </p>
      <textarea
        className="mt-2 w-full min-h-[72px] resize-y rounded-md border border-canvas-border bg-canvas-surface px-2 py-1.5 text-xs text-canvas-text"
        maxLength={2000}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder="What would make Cloud Sync more useful?"
        data-testid="early-access-feedback-input"
      />
      <button
        type="button"
        className="btn btn-secondary mt-2 w-full text-xs"
        disabled={busy}
        data-testid="early-access-feedback-send"
        onClick={() => void send()}
      >
        {busy ? 'Sending…' : 'Send feedback'}
      </button>
    </div>
  );
}