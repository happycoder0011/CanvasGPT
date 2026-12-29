import React, { useState, useEffect, useRef, useCallback } from 'react';
import { inlineClaudeKey, useSettingsStore, type AIProvider } from '@/stores/settings.store';
import { DICTATION_LANGS, pickVoiceModel, type VoiceQuality } from '@/lib/speech/models';
import { Key, Eye, EyeOff, Check, Zap, Crown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AgentProviderSettings } from './AgentProviderSettings';
import { TemplateSettings } from '@/components/templates/TemplateSettings';
import { CloseButton } from '@/components/ui/CloseButton';
import { useDialogEscape } from '@/hooks/useDialogEscape';

export function ApiKeyModal() {
  const showSettings = useSettingsStore((s) => s.showSettings);
  const apiKey = useSettingsStore((s) => inlineClaudeKey(s));
  const sharedFromAgent = useSettingsStore((s) => !s.apiKey && !!s.keys.anthropic);
  const provider = useSettingsStore((s) => s.provider);
  const setApiKey = useSettingsStore((s) => s.setApiKey);
  const clearApiKey = useSettingsStore((s) => s.clearApiKey);
  const setProvider = useSettingsStore((s) => s.setProvider);
  const setShowSettings = useSettingsStore((s) => s.setShowSettings);

  const [draft, setDraft] = useState('');
  const [showKey, setShowKey] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const close = useCallback(() => setShowSettings(false), [setShowSettings]);
  useDialogEscape(showSettings, close);

  useEffect(() => {
    if (showSettings) {
      setDraft(apiKey);
    }
  }, [showSettings, apiKey]);

  if (!showSettings) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (draft.trim()) {
      setApiKey(draft.trim());
      close();
    }
  };

  const maskedKey = apiKey
    ? apiKey.slice(0, 10) + '...' + apiKey.slice(-4)
    : '';

  const providers: { id: AIProvider; label: string; desc: string; icon: React.FC<{ className?: string }>; badge: string; badgeColor: string }[] = [
    {
      id: 'gemini-free',
      label: 'Gemini Flash',
      desc: 'Free tier — no key needed',
      icon: Zap,
      badge: 'FREE',
      badgeColor: 'bg-emerald-100 text-emerald-800',
    },
    {
      id: 'anthropic',
      label: 'Claude (Anthropic)',
      desc: 'Bring your own API key',
      icon: Crown,
      badge: 'PRO',
      badgeColor: 'bg-canvas-accent/20 text-canvas-accent',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className="w-[min(440px,100%)] max-h-[92vh] overflow-y-auto bg-canvas-surface border border-canvas-border rounded-2xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-canvas-line">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-canvas-accent/20 flex items-center justify-center shrink-0">
              <Key className="w-4 h-4 text-canvas-accent" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-canvas-text">AI Settings</h2>
              <p className="text-xs text-canvas-muted">Your provider and key for the map agent and inline AI</p>
            </div>
          </div>
          <CloseButton onClick={close} label="Close settings" testId="settings-close" />
        </div>

        <div className="p-5 space-y-4">
          <TemplateSettings />
          {/* Map agent: the main AI feature and the one the input bar is gated on. */}
          <AgentProviderSettings />

          <section data-testid="inline-ai-settings" aria-labelledby="inline-ai-title" className="space-y-3 pt-3 border-t border-canvas-border/30">
          <div>
            <h3 id="inline-ai-title" className="text-xs font-medium text-canvas-text">Inline AI (Cmd+K on a block)</h3>
            <p className="text-xs text-canvas-muted mt-0.5">Quick edits and questions on a single block. Separate from the map agent above, except that a Claude key is shared: saving it in either place serves both.</p>
          </div>
          {/* Provider toggle */}
          <div className="space-y-2">
            {providers.map(({ id, label, desc, icon: Icon, badge, badgeColor }) => (
              <button
                key={id}
                type="button"
                onClick={() => { setProvider(id); if (id === 'anthropic') setTimeout(() => inputRef.current?.focus(), 50); }}
                className={cn(
                  'w-full flex items-center gap-3 px-4 py-3 rounded-xl border transition-all text-left',
                  provider === id
                    ? 'border-canvas-accent/50 bg-canvas-accent/5'
                    : 'border-canvas-border/30 hover:border-canvas-border/60 bg-transparent',
                )}
              >
                <div className={cn(
                  'w-8 h-8 rounded-lg flex items-center justify-center',
                  provider === id ? 'bg-canvas-accent/20' : 'bg-canvas-border/20',
                )}>
                  <Icon className={cn('w-4 h-4', provider === id ? 'text-canvas-accent' : 'text-canvas-muted')} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={cn('text-xs font-medium', provider === id ? 'text-canvas-text' : 'text-canvas-muted')}>{label}</span>
                    <span className={cn('badge', badgeColor)}>{badge}</span>
                  </div>
                  <p className="text-xs text-canvas-muted mt-0.5">{desc}</p>
                </div>
                <div className={cn(
                  'w-4 h-4 rounded-full border-2 flex items-center justify-center transition-colors',
                  provider === id ? 'border-canvas-accent' : 'border-canvas-border',
                )}>
                  {provider === id && <div className="w-2 h-2 rounded-full bg-canvas-accent" />}
                </div>
              </button>
            ))}
          </div>

          {/* Anthropic key input — only shown when anthropic is selected */}
          {provider === 'anthropic' && (
            <form onSubmit={handleSave} className="space-y-3 pt-2 border-t border-canvas-border/30">
              {/* Current key status */}
              {apiKey && sharedFromAgent && (
                <p data-testid="inline-key-shared" className="text-xs text-canvas-muted">Using the Claude key saved under Map agent.</p>
              )}
              {apiKey && (
                <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-green-500/5 border border-green-500/20">
                  <div className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-emerald-800" />
                    <span className="text-xs text-emerald-800 font-mono">{maskedKey}</span>
                  </div>
                  <button
                    type="button"
                    onClick={clearApiKey}
                    className="btn btn-danger-quiet text-xs px-2 py-1"
                  >
                    Remove
                  </button>
                </div>
              )}

              <div>
                <label className="block text-xs text-canvas-muted mb-1.5">
                  Anthropic API Key
                </label>
                <div className="relative">
                  <input
                    ref={inputRef}
                    type={showKey ? 'text' : 'password'}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="sk-ant-..."
                    className="w-full bg-canvas-bg/50 text-canvas-text text-sm rounded-lg px-3 py-2.5 pr-10 border border-canvas-line focus:border-canvas-accent/50 placeholder:text-canvas-muted font-mono"
                    onKeyDown={(e) => e.stopPropagation()}
                  />
                  <button
                    type="button"
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    onClick={() => setShowKey(!showKey)}
                    className="btn-icon absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5"
                  >
                    {showKey ? <EyeOff className="w-3.5 h-3.5" aria-hidden /> : <Eye className="w-3.5 h-3.5" aria-hidden />}
                  </button>
                </div>
              </div>

              <p className="text-xs text-canvas-muted leading-relaxed">
                Your key is stored in localStorage and proxied through our edge function.
                It never touches a database.
              </p>

              <button
                type="submit"
                disabled={!draft.trim() || draft.trim() === apiKey}
                className="btn btn-primary w-full text-xs"
              >
                Save Key
              </button>
            </form>
          )}

          {/* Gemini info */}
          {provider === 'gemini-free' && (
            <div className="pt-2 border-t border-canvas-border/30">
              <p className="text-xs text-canvas-muted leading-relaxed">
                Uses Google Gemini 2.0 Flash via a shared server key. Free with rate limits (15 req/min).
                For unlimited usage, switch to Claude with your own key.
              </p>
              <button
                type="button"
                onClick={close}
                className="btn btn-secondary w-full mt-3 text-xs border-emerald-700/40 bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
              >
                Ready to go!
              </button>
            </div>
          )}
          </section>
          <VoiceSettings />
        </div>
      </div>
    </div>
  );
}

function VoiceSettings() {
  const dictationLang = useSettingsStore((s) => s.dictationLang);
  const setDictationLang = useSettingsStore((s) => s.setDictationLang);
  const voiceQuality = useSettingsStore((s) => s.voiceQuality);
  const setVoiceQuality = useSettingsStore((s) => s.setVoiceQuality);
  const cloudTranscription = useSettingsStore((s) => s.cloudTranscription);
  const setCloudTranscription = useSettingsStore((s) => s.setCloudTranscription);
  const settingsFocus = useSettingsStore((s) => s.settingsFocus);
  const showSettings = useSettingsStore((s) => s.showSettings);
  const savedOpenai = useSettingsStore((s) => s.keys.openai ?? '');
  const savedGroq = useSettingsStore((s) => s.keys.groq ?? '');
  const setProviderKey = useSettingsStore((s) => s.setProviderKey);
  const [openai, setOpenai] = useState('');
  const [groq, setGroq] = useState('');
  const openaiRef = useRef<HTMLInputElement>(null);
  const model = pickVoiceModel(voiceQuality, dictationLang);
  const langs = Array.from(new Set([...DICTATION_LANGS, dictationLang].filter(Boolean)));

  useEffect(() => {
    if (showSettings && (settingsFocus === 'voice-key' || settingsFocus === 'voice')) {
      const t = window.setTimeout(() => {
        openaiRef.current?.scrollIntoView({ block: 'center' });
        if (settingsFocus === 'voice-key') openaiRef.current?.focus();
      }, 50);
      return () => window.clearTimeout(t);
    }
  }, [showSettings, settingsFocus]);

  return (
    <div data-testid="voice-settings" className="space-y-2.5 pt-3 border-t border-canvas-border/30">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-canvas-text">Voice</span>
        <span className="badge bg-canvas-border/30 text-canvas-muted">
          {model.label} · ~{model.approxMB} MB
        </span>
      </div>
      <label className="block text-xs text-canvas-muted">
        Language
        <select
          data-testid="dictation-lang"
          aria-label="Dictation language"
          value={langs.includes(dictationLang) ? dictationLang : 'en-US'}
          onChange={(e) => setDictationLang(e.target.value)}
          className="mt-1 w-full bg-canvas-bg/50 text-canvas-text text-xs rounded-lg px-3 py-2 border border-canvas-line focus:border-canvas-accent/50"
        >
          {langs.map((code) => (
            <option key={code} value={code}>
              {code === 'en-IN' ? 'English (India)' : code === 'en-US' ? 'English (US)' : code === 'hi-IN' ? 'Hindi (India)' : code}
            </option>
          ))}
        </select>
      </label>
      <div>
        <span className="block text-xs text-canvas-muted mb-1">Voice model</span>
        <div className="flex gap-2" data-testid="voice-quality" role="group" aria-label="Voice model">
          {([
            { id: 'fast' as VoiceQuality, label: 'Fast', hint: 'On-device, smaller download' },
            { id: 'accurate' as VoiceQuality, label: 'Accurate', hint: 'Larger download, better quality' },
          ]).map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`voice-quality-${opt.id}`}
              onClick={() => setVoiceQuality(opt.id)}
              className={cn(
                'flex-1 px-3 py-2 rounded-lg border text-left transition-colors',
                voiceQuality === opt.id
                  ? 'border-canvas-accent/50 bg-canvas-accent/5'
                  : 'border-canvas-border/30 hover:border-canvas-border/60',
              )}
            >
              <span className={cn('block text-xs font-medium', voiceQuality === opt.id ? 'text-canvas-text' : 'text-canvas-muted')}>{opt.label}</span>
              <span className="block text-xs text-canvas-muted mt-0.5">{opt.hint}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-canvas-muted leading-relaxed">
        Chrome and Safari use built-in speech recognition for free. Brave (and other browsers) transcribe on this device — the first use downloads a model from Hugging Face and caches it. The Grok key is never used for voice. On a Mac you can also press Fn twice for system dictation.
      </p>
      <label className="flex items-start gap-2 text-xs text-canvas-muted cursor-pointer">
        <input
          data-testid="cloud-transcription"
          type="checkbox"
          className="mt-0.5"
          checked={cloudTranscription}
          onChange={(e) => setCloudTranscription(e.target.checked)}
        />
        <span>Use cloud transcription with my OpenAI or Groq key</span>
      </label>
      {cloudTranscription && (
        <div className="space-y-2">
          <div className="relative">
            <input
              ref={openaiRef}
              data-testid="openai-key-input"
              aria-label="OpenAI API key for voice"
              type="password"
              value={openai}
              onChange={(e) => setOpenai(e.target.value)}
              placeholder={savedOpenai ? `OpenAI key …${savedOpenai.slice(-4)}` : 'OpenAI key (sk-…)'}
              className="w-full bg-canvas-bg/50 text-canvas-text text-sm rounded-lg px-3 py-2 border border-canvas-line focus:border-canvas-accent/50 placeholder:text-canvas-muted font-mono"
              onKeyDown={(e) => e.stopPropagation()}
            />
          </div>
          <div className="relative">
            <input
              data-testid="groq-key-input"
              aria-label="Groq API key for voice"
              type="password"
              value={groq}
              onChange={(e) => setGroq(e.target.value)}
              placeholder={savedGroq ? `Groq key …${savedGroq.slice(-4)}` : 'Groq key (gsk-…)'}
              className="w-full bg-canvas-bg/50 text-canvas-text text-sm rounded-lg px-3 py-2 border border-canvas-line focus:border-canvas-accent/50 placeholder:text-canvas-muted font-mono"
              onKeyDown={(e) => e.stopPropagation()}
            />
          </div>
          <button
            type="button"
            className="btn btn-primary w-full text-xs"
            onClick={() => {
              if (openai.trim()) { setProviderKey('openai', openai.trim()); setOpenai(''); }
              if (groq.trim()) { setProviderKey('groq', groq.trim()); setGroq(''); }
            }}
          >
            Save voice keys
          </button>
        </div>
      )}
    </div>
  );
}
