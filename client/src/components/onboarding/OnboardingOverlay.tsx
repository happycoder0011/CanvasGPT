import React, { useCallback, useEffect, useState } from 'react';
import { Mic, CornerDownLeft } from 'lucide-react';
import { AgentDemo } from './AgentDemo';
import { track } from '@/lib/analytics';
import { useSettingsStore } from '@/stores/settings.store';
import { CloseButton } from '@/components/ui/CloseButton';
import { cn } from '@/lib/utils';
import { fetchCloudStatus, startGoogleSignIn } from '@/lib/cloud/api';
import { getAgentStatus } from '@/lib/agent/provider';
import { configureTurnstile, requestTurnstile } from '@/lib/cloud/turnstile';
import { useUIStore } from '@/stores/ui.store';
import { TemplatePicker } from '@/components/templates/TemplatePicker';
import { getTemplate, type TemplateId } from '@/lib/templates';
import { useCanvasStore } from '@/stores/canvas.store';

export interface OnboardingOverlayProps {
  onFinish: () => void;
}

export function OnboardingOverlay({ onFinish }: OnboardingOverlayProps) {
  const [phase, setPhase] = useState<'demo' | 'template' | 'cta'>('demo');
  const [typing, setTyping] = useState('');
  const [freeTrial, setFreeTrial] = useState(false);
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [templateId, setTemplateId] = useState<TemplateId>('book');
  const openSettings = useSettingsStore((s) => s.openSettings);
  const setOfflineOk = useSettingsStore((s) => s.setOfflineOk);
  const setHideAgentInput = useUIStore((s) => s.setHideAgentInput);
  const setTemplate = useCanvasStore((s) => s.setTemplate);
  const toast = useUIStore((s) => s.toast);

  useEffect(() => {
    void Promise.all([fetchCloudStatus(), getAgentStatus()]).then(([cloud, agent]) => {
      setOauthConfigured(cloud.oauthConfigured);
      setFreeTrial(!!agent.sharedGemini?.available);
      configureTurnstile({ siteKey: cloud.turnstileSiteKey, required: cloud.turnstileRequired });
    });
  }, []);

  // Hide the real agent bar only during the canned demo (fake bar sits in its place).
  useEffect(() => {
    setHideAgentInput(phase === 'demo');
    return () => setHideAgentInput(false);
  }, [phase, setHideAgentInput]);

  const finish = useCallback((event: 'onboarding_completed' | 'onboarding_skipped') => {
    setHideAgentInput(false);
    track(event);
    onFinish();
  }, [onFinish, setHideAgentInput]);

  const skip = () => finish('onboarding_skipped');

  React.useEffect(() => {
    track('onboarding_started');
  }, []);

  return (
    <div className="fixed inset-0 z-[160] pointer-events-none" data-testid="onboarding-overlay">
      {phase === 'demo' && (
        <>
          {/* No full-screen dim — keep the demo map bright and readable. */}
          <div
            className="pointer-events-auto absolute top-[4.25rem] left-1/2 -translate-x-1/2 z-[170] flex items-center gap-3 max-sm:top-28 max-sm:left-3 max-sm:right-3 max-sm:translate-x-0 max-sm:justify-center max-sm:flex-wrap"
            data-testid="onboarding-demo-banner"
          >
            <p className="text-xs text-canvas-text bg-canvas-surface border border-canvas-border rounded-full px-3 py-1.5 shadow-md">
              Watch a quick demo — your notes become a linked map
            </p>
            <button type="button" data-testid="onboarding-skip" onClick={skip} className="btn btn-secondary text-xs shadow-md">
              Skip
            </button>
          </div>
          {/* Same footprint as AgentInputBar so nothing peeks through underneath. */}
          <div
            className="pointer-events-none fixed bottom-5 left-1/2 -translate-x-1/2 z-[170] w-[min(40rem,calc(100vw-2rem))] flex items-end gap-2 pl-4 pr-2 py-2.5 rounded-2xl border border-canvas-accent/55 bg-canvas-surface shadow-lg max-sm:bottom-[max(1rem,env(safe-area-inset-bottom))]"
            data-testid="onboarding-demo-input"
            aria-hidden
          >
            <span className="w-2 h-2 rounded-full shrink-0 mb-2.5 bg-canvas-accent animate-pulse" />
            <p className="flex-1 text-sm text-canvas-text min-h-[1.25rem] py-1.5 leading-5">
              {typing || <span className="text-canvas-muted">Typing a note…</span>}
              {typing ? <span className="inline-block w-0.5 h-4 ml-0.5 bg-canvas-accent animate-pulse align-middle" /> : null}
            </p>
            <Mic className="w-4 h-4 text-canvas-muted shrink-0 mb-2" />
            <CornerDownLeft className="w-4 h-4 text-canvas-muted shrink-0 mb-2" />
          </div>
          <AgentDemo onComplete={() => setPhase('template')} onTypingPreview={setTyping} />
        </>
      )}

      {phase === 'template' && (
        <div className="pointer-events-auto absolute inset-0 flex flex-col items-center justify-end pb-28 px-4 bg-black/15">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Choose a canvas template"
            data-testid="onboarding-template"
            className="relative w-[min(440px,100%)] rounded-2xl border border-canvas-border bg-canvas-surface p-5 shadow-2xl"
          >
            <div className="absolute right-3 top-3">
              <CloseButton onClick={skip} label="Close onboarding" testId="onboarding-close" />
            </div>
            <h2 className="text-base font-medium text-canvas-text pr-8">How will you use this canvas?</h2>
            <p className="mt-2 text-sm text-canvas-muted leading-relaxed">
              Book, Research, or Notes — you can change this later without losing content.
            </p>
            <div className="mt-4">
              <TemplatePicker value={templateId} onChange={setTemplateId} compact />
            </div>
            <button
              type="button"
              data-testid="onboarding-template-continue"
              className="btn btn-primary text-sm mt-4 w-full"
              onClick={() => {
                setTemplate(templateId);
                useCanvasStore.getState().setBook({ canvasTitle: getTemplate(templateId).name });
                setPhase('cta');
              }}
            >
              Continue with {getTemplate(templateId).name}
            </button>
          </div>
        </div>
      )}

      {phase === 'cta' && (
        <div className="pointer-events-auto absolute inset-0 flex flex-col items-center justify-end pb-28 px-4 bg-black/15">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Get started"
            data-testid="onboarding-cta"
            className="relative w-[min(420px,100%)] rounded-2xl border border-canvas-border bg-canvas-surface p-5 shadow-2xl"
          >
            <div className="absolute right-3 top-3">
              <CloseButton onClick={skip} label="Close onboarding" testId="onboarding-close" />
            </div>
            <h2 className="text-base font-medium text-canvas-text pr-8">Start with the agent bar</h2>
            <p className="mt-2 text-sm text-canvas-muted leading-relaxed">
              Type or dictate notes below. The agent places and links them on the canvas. Toolbar blocks are optional —
              double-click any block to edit.
            </p>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {freeTrial && oauthConfigured ? (
                <button
                  type="button"
                  data-testid="onboarding-try-free"
                  className="btn btn-primary text-sm"
                  onClick={() => {
                    void (async () => {
                      try {
                        track('onboarding_completed');
                        setHideAgentInput(false);
                        const status = await fetchCloudStatus();
                        configureTurnstile({ siteKey: status.turnstileSiteKey, required: status.turnstileRequired });
                        if (status.user) {
                          onFinish();
                          toast('You are signed in — try a note in the agent bar with free Gemini.', 'success');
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
                    })();
                  }}
                >
                  Sign in to try free Gemini
                </button>
              ) : null}
              <button
                type="button"
                data-testid="onboarding-add-key"
                className={cn('btn text-sm', freeTrial && oauthConfigured ? 'btn-secondary' : 'btn-primary')}
                onClick={() => {
                  track('onboarding_completed');
                  setHideAgentInput(false);
                  openSettings('agent-key');
                  onFinish();
                }}
              >
                Add my AI key
              </button>
              <button
                type="button"
                data-testid="onboarding-continue-offline"
                className="btn btn-secondary text-sm"
                onClick={() => {
                  setOfflineOk(true);
                  finish('onboarding_completed');
                }}
              >
                Continue without AI
              </button>
            </div>
            <p className="mt-3 text-xs text-canvas-muted">
              {freeTrial
                ? 'Signed-in visitors get a daily free Gemini allowance for the map agent. Speech-to-text never uses the shared key.'
                : 'Tip: use the toolbar to add blocks manually when you want more control.'}
            </p>
            <div
              className={cn(
                'absolute left-1/2 -translate-x-1/2 -bottom-3 w-0 h-0',
                'border-l-8 border-r-8 border-t-8 border-l-transparent border-r-transparent border-t-canvas-surface',
              )}
              aria-hidden
            />
          </div>
          <p className="mt-6 text-xs text-canvas-muted pointer-events-none animate-bounce">
            ↓ Agent input
          </p>
        </div>
      )}
    </div>
  );
}
