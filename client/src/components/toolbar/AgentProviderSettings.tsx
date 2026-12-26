import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, Check, Loader2, Plug } from 'lucide-react';
import { useSettingsStore } from '@/stores/settings.store';
import { PROVIDERS, getProvider, isProviderId, type ProviderId } from '@/lib/providers/registry';
import { UrlError, validateBaseUrl } from '@/lib/providers/security';
import { isProviderConfigured } from '@/lib/agent/provider';
import { listModels, testConnection } from '@/lib/agent/providerClient';
import { LLMError } from '@/lib/agent/llm';
import { cn } from '@/lib/utils';

type Msg = { tone: 'ok' | 'error' | 'info'; text: string } | null;

const errText = (e: unknown) => {
  if (e instanceof LLMError) return e.status === 401 ? `Key rejected: ${e.message}` : e.status === 429 ? `Rate limited: ${e.message}` : e.message;
  return e instanceof Error ? e.message : String(e);
};

/** URL problems for the base-URL field, or '' when fine. Cloud custom URLs must be https and public; localhost may be http. */
export function baseUrlProblem(id: ProviderId, url: string): string {
  const info = getProvider(id);
  if (!url.trim()) return info.needsBaseUrl ? 'Enter the base URL, e.g. https://api.example.com/v1' : '';
  try { validateBaseUrl(url, { mode: 'browser' }); return ''; } catch (e) { return e instanceof UrlError ? e.message : 'Invalid URL'; }
}

/** Map agent settings: provider dropdown, per-provider key, model picker, base URL, Test connection. */
export function AgentProviderSettings() {
  const keys = useSettingsStore((s) => s.keys);
  const config = useSettingsStore((s) => s.config);
  const serverKeys = useSettingsStore((s) => s.serverKeys);
  const localReachable = useSettingsStore((s) => s.localReachable);
  const showSettings = useSettingsStore((s) => s.showSettings);
  const settingsFocus = useSettingsStore((s) => s.settingsFocus);
  const saveAgentSettings = useSettingsStore((s) => s.saveAgentSettings);
  const setProviderKey = useSettingsStore((s) => s.setProviderKey);
  const setShowSettings = useSettingsStore((s) => s.setShowSettings);

  const [provider, setProvider] = useState<ProviderId>(config.provider);
  const [key, setKey] = useState('');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [promptMode, setPromptMode] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [fetched, setFetched] = useState<string[]>([]);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState<'test' | 'models' | null>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const info = getProvider(provider);
  const state = { keys, config, serverKeys, localReachable };
  const storedKey = keys[provider] ?? '';
  const hasServerKey = serverKeys?.[provider] === true;

  // Load the drafts for the chosen provider.
  const load = (id: ProviderId) => {
    const p = getProvider(id);
    setProvider(id);
    setKey('');
    setModel(config.models[id] ?? p.defaultModel);
    setBaseUrl(config.baseUrls[id] ?? (p.local ? p.baseUrl ?? '' : ''));
    setPromptMode(!!config.promptMode[id]);
    setFetched([]);
    setMsg(null);
  };
  useEffect(() => { if (showSettings) load(config.provider); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [showSettings]);
  useEffect(() => {
    if (showSettings && settingsFocus === 'agent-key') {
      const t = window.setTimeout(() => keyRef.current?.focus(), 50);
      return () => window.clearTimeout(t);
    }
  }, [showSettings, settingsFocus, provider]);

  const urlProblem = (info.needsBaseUrl || info.local || baseUrl.trim()) ? baseUrlProblem(provider, baseUrl) : '';
  const modelOptions = useMemo(() => [...new Set([...fetched, ...info.models])], [fetched, info.models]);
  const effectiveKey = key.trim() || storedKey;
  const needsKey = !info.keyOptional && !hasServerKey;

  const connection = () => ({
    provider, key: effectiveKey || undefined, model, baseUrl: baseUrl.trim() || undefined, promptMode,
  });

  const onFetch = async () => {
    if (urlProblem) return setMsg({ tone: 'error', text: urlProblem });
    if (needsKey && !effectiveKey) return setMsg({ tone: 'error', text: 'Enter an API key first' });
    setBusy('models'); setMsg(null);
    try {
      const list = await listModels({ provider, key: effectiveKey || undefined, baseUrl: baseUrl.trim() || undefined });
      setFetched(list);
      setMsg({ tone: list.length ? 'ok' : 'info', text: list.length ? `${list.length} models available` : 'The provider returned no models. Type a model id.' });
    } catch (e) { setMsg({ tone: 'error', text: `Could not list models: ${errText(e)}. You can still type a model id.` }); }
    finally { setBusy(null); }
  };

  const onTest = async () => {
    if (urlProblem) return setMsg({ tone: 'error', text: urlProblem });
    if (needsKey && !effectiveKey) return setMsg({ tone: 'error', text: 'Enter an API key first' });
    if (!model.trim() && !info.defaultModel) return setMsg({ tone: 'error', text: 'Enter a model id' });
    setBusy('test'); setMsg(null);
    try {
      const r = await testConnection(connection());
      setMsg({ tone: 'ok', text: `Connected to ${info.label} · ${r.model} · ${r.ms} ms` });
    } catch (e) { setMsg({ tone: 'error', text: errText(e) }); }
    finally { setBusy(null); }
  };

  const onSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (urlProblem) return setMsg({ tone: 'error', text: urlProblem });
    if (info.needsBaseUrl && !model.trim()) return setMsg({ tone: 'error', text: 'Enter a model id' });
    if (needsKey && !effectiveKey) return setMsg({ tone: 'error', text: `Enter your ${info.short} API key` });
    saveAgentSettings({
      provider,
      key: key.trim() ? key.trim() : undefined,
      model: model.trim() || info.defaultModel,
      baseUrl: info.needsBaseUrl || info.local ? baseUrl.trim() : undefined,
      promptMode,
    });
    setKey('');
    setShowSettings(false);
  };

  const configured = isProviderConfigured(provider, state);
  const badge = storedKey ? `KEY …${storedKey.slice(-4)}` : hasServerKey ? 'SERVER KEY' : info.local ? (localReachable[provider] ? 'RUNNING' : 'LOCAL') : configured ? 'SET' : 'NOT SET';

  return (
    <form data-testid="agent-settings" className="space-y-2.5" onSubmit={onSave}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-canvas-text">Map agent <span className="font-normal text-canvas-muted/70">· the input bar at the bottom</span></span>
        <span data-testid="agent-key-badge" className={cn('text-[9px] font-bold px-1.5 py-0.5 rounded', configured ? 'bg-emerald-100 text-emerald-800' : 'bg-canvas-border/30 text-canvas-muted')}>{badge}</span>
      </div>

      <label className="block text-[10px] text-canvas-muted">
        Provider
        <select
          data-testid="provider-select"
          aria-label="AI provider"
          value={provider}
          onChange={(e) => isProviderId(e.target.value) && load(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
          className="mt-1 w-full bg-canvas-bg/50 text-canvas-text text-sm rounded-lg px-3 py-2 outline-none border border-canvas-border/50 focus:border-canvas-accent/50"
        >
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}{isProviderConfigured(p.id, state) ? ' ✓' : ''}</option>
          ))}
        </select>
      </label>

      {(info.needsBaseUrl || info.local) && (
        <div>
          <input
            data-testid="base-url-input"
            aria-label="Base URL"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={info.local ? info.baseUrl : 'https://api.example.com/v1'}
            spellCheck={false}
            className={cn('w-full bg-canvas-bg/50 text-canvas-text text-xs rounded-lg px-3 py-2 outline-none border font-mono', urlProblem ? 'border-red-500/60' : 'border-canvas-border/50 focus:border-canvas-accent/50')}
            onKeyDown={(e) => e.stopPropagation()}
          />
          {urlProblem && <p data-testid="base-url-error" role="alert" className="text-[10px] text-red-400 mt-1">{urlProblem}</p>}
          {info.local && <p className="text-[10px] text-canvas-muted/60 mt-1">Called straight from your browser. Allow this page's origin in the server (e.g. OLLAMA_ORIGINS).</p>}
        </div>
      )}

      {!info.local && (
        <div className="relative">
          <input
            ref={keyRef}
            data-testid="agent-key-input"
            aria-label={`${info.label} API key`}
            autoFocus={settingsFocus === 'agent-key'}
            type={reveal ? 'text' : 'password'}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={storedKey ? `Replace key (${info.keyPlaceholder})` : info.keyPlaceholder}
            autoComplete="off"
            className="w-full bg-canvas-bg/50 text-canvas-text text-sm rounded-lg px-3 py-2 pr-10 outline-none border border-canvas-border/50 focus:border-canvas-accent/50 placeholder:text-canvas-muted/40 font-mono"
            onKeyDown={(e) => e.stopPropagation()}
          />
          <button type="button" aria-label={reveal ? 'Hide key' : 'Show key'} onClick={() => setReveal(!reveal)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-canvas-muted hover:text-canvas-text">
            {reveal ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      )}

      <div className="flex gap-2">
        <input
          data-testid="agent-model-input"
          aria-label={`${info.label} model`}
          list="agent-model-options"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="Model id"
          spellCheck={false}
          className="flex-1 min-w-0 bg-canvas-bg/50 text-canvas-text text-xs rounded-lg px-3 py-2 outline-none border border-canvas-border/50 focus:border-canvas-accent/50 font-mono"
          onKeyDown={(e) => e.stopPropagation()}
        />
        <datalist id="agent-model-options" data-testid="agent-model-options">
          {modelOptions.map((m) => <option key={m} value={m} />)}
        </datalist>
        <button
          type="button"
          data-testid="fetch-models"
          onClick={onFetch}
          disabled={busy !== null}
          className="px-3 py-2 rounded-lg text-[11px] text-canvas-text border border-canvas-border/50 hover:bg-canvas-border/30 disabled:opacity-40"
          title="Load the provider's model list"
        >
          {busy === 'models' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Models'}
        </button>
      </div>

      <details className="text-[10px] text-canvas-muted">
        <summary className="cursor-pointer select-none">Advanced</summary>
        <label className="mt-1.5 flex items-start gap-2">
          <input data-testid="prompt-mode" type="checkbox" checked={promptMode} onChange={(e) => setPromptMode(e.target.checked)} className="mt-0.5" />
          <span>This model has no tool calling: use JSON prompt mode (validated, one repair retry). Detected automatically when the provider reports it.</span>
        </label>
      </details>

      <p className="text-[10px] text-canvas-muted/60 leading-relaxed">
        {info.local
          ? `${info.label} runs on your machine; nothing goes through the app server.`
          : 'Your key is stored only in this browser (localStorage) and sent with each request through the app proxy to the provider. It is never stored on the server.'}
        {' '}The input bar stays locked until a provider is set. "continue without AI" on the bar opts into offline rules.
      </p>

      {msg && (
        <p data-testid="agent-settings-msg" role="status" className={cn('text-[11px] flex items-start gap-1.5', msg.tone === 'ok' ? 'text-emerald-800' : msg.tone === 'error' ? 'text-red-700' : 'text-canvas-muted')}>
          {msg.tone === 'ok' && <Check className="w-3.5 h-3.5 shrink-0 mt-px" />}
          <span className="break-words min-w-0">{msg.text}</span>
        </p>
      )}

      <div className="flex gap-2">
        <button type="submit" data-testid="agent-save" className="flex-1 py-2 rounded-lg bg-canvas-accent text-white text-xs font-medium hover:bg-canvas-accent/90">Save</button>
        <button
          type="button"
          data-testid="test-connection"
          onClick={onTest}
          disabled={busy !== null}
          className="px-3 py-2 rounded-lg text-xs text-canvas-text border border-canvas-border/50 hover:bg-canvas-border/30 disabled:opacity-40 flex items-center gap-1.5"
        >
          {busy === 'test' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />}
          Test connection
        </button>
        {storedKey && (
          <button type="button" data-testid="agent-remove-key" onClick={() => { setProviderKey(provider, ''); setMsg({ tone: 'info', text: 'Key removed' }); }} className="px-3 py-2 rounded-lg text-[11px] text-red-400 hover:bg-red-500/10">Remove key</button>
        )}
      </div>
    </form>
  );
}
