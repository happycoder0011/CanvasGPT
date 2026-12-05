/**
 * Provider registry for the map agent. Pure data + tiny helpers, no imports from
 * the app, so the browser client, the Pages Function and the Express twin can all use it.
 */
export type ProviderId =
  | 'xai' | 'openai' | 'anthropic' | 'gemini' | 'groq' | 'openrouter'
  | 'mistral' | 'deepseek' | 'ollama' | 'lmstudio' | 'custom';

/** Wire format an adapter speaks. */
export type ProviderKind = 'openai' | 'anthropic' | 'gemini';

/** How a provider returns structured (schema-constrained) output. */
export type StructuredMode = 'json_schema' | 'json_object' | 'prompt';

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  /** Short name used in messages, e.g. "Grok key was rejected". */
  short: string;
  kind: ProviderKind;
  /** Fixed API base (no trailing slash). Custom has none: the user supplies it. */
  baseUrl?: string;
  /** Reached directly from the browser (localhost), never through the proxy. */
  local?: boolean;
  /** The user must supply a base URL. */
  needsBaseUrl?: boolean;
  /** The key is optional (local servers, some custom gateways). */
  keyOptional?: boolean;
  keyPlaceholder: string;
  keyHelpUrl?: string;
  defaultModel: string;
  /** Curated fallbacks for the model picker (a free-text id is always allowed). */
  models: string[];
  /** GET /models is available. */
  listsModels: boolean;
  structured: StructuredMode;
  /** Server-side env var that can stand in for a browser key. */
  envKey?: string;
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: 'xai', label: 'xAI Grok', short: 'Grok', kind: 'openai', baseUrl: 'https://api.x.ai/v1',
    keyPlaceholder: 'xai-…', keyHelpUrl: 'https://console.x.ai', defaultModel: 'grok-4.7',
    models: ['grok-4.7', 'grok-4', 'grok-3', 'grok-3-mini'], listsModels: true, structured: 'json_schema', envKey: 'XAI_API_KEY',
  },
  {
    id: 'openai', label: 'OpenAI', short: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: 'sk-…', keyHelpUrl: 'https://platform.openai.com/api-keys', defaultModel: 'gpt-4.1-mini',
    models: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4o-mini'], listsModels: true, structured: 'json_schema', envKey: 'OPENAI_API_KEY',
  },
  {
    id: 'anthropic', label: 'Anthropic Claude', short: 'Claude', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1',
    keyPlaceholder: 'sk-ant-…', keyHelpUrl: 'https://console.anthropic.com/settings/keys', defaultModel: 'claude-sonnet-4-5',
    models: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-5'], listsModels: true, structured: 'json_schema', envKey: 'ANTHROPIC_API_KEY',
  },
  {
    id: 'gemini', label: 'Google Gemini', short: 'Gemini', kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    keyPlaceholder: 'AIza…', keyHelpUrl: 'https://aistudio.google.com/apikey', defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite'], listsModels: true, structured: 'json_schema', envKey: 'GEMINI_API_KEY',
  },
  {
    id: 'groq', label: 'Groq', short: 'Groq', kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1',
    keyPlaceholder: 'gsk_…', keyHelpUrl: 'https://console.groq.com/keys', defaultModel: 'llama-3.3-70b-versatile',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'], listsModels: true, structured: 'json_object',
  },
  {
    id: 'openrouter', label: 'OpenRouter', short: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: 'sk-or-…', keyHelpUrl: 'https://openrouter.ai/keys', defaultModel: 'openai/gpt-4o-mini',
    models: ['openai/gpt-4o-mini', 'anthropic/claude-sonnet-4.5', 'google/gemini-2.5-flash', 'meta-llama/llama-3.3-70b-instruct'], listsModels: true, structured: 'json_schema',
  },
  {
    id: 'mistral', label: 'Mistral', short: 'Mistral', kind: 'openai', baseUrl: 'https://api.mistral.ai/v1',
    keyPlaceholder: 'Mistral API key', keyHelpUrl: 'https://console.mistral.ai/api-keys', defaultModel: 'mistral-large-latest',
    models: ['mistral-large-latest', 'mistral-small-latest'], listsModels: true, structured: 'json_schema',
  },
  {
    id: 'deepseek', label: 'DeepSeek', short: 'DeepSeek', kind: 'openai', baseUrl: 'https://api.deepseek.com/v1',
    keyPlaceholder: 'sk-…', keyHelpUrl: 'https://platform.deepseek.com/api_keys', defaultModel: 'deepseek-chat',
    models: ['deepseek-chat'], listsModels: true, structured: 'json_object',
  },
  {
    id: 'ollama', label: 'Ollama (local)', short: 'Ollama', kind: 'openai', baseUrl: 'http://localhost:11434/v1', local: true, keyOptional: true,
    keyPlaceholder: 'No key needed', defaultModel: 'llama3.1',
    models: ['llama3.1', 'qwen2.5', 'mistral'], listsModels: true, structured: 'json_schema',
  },
  {
    id: 'lmstudio', label: 'LM Studio (local)', short: 'LM Studio', kind: 'openai', baseUrl: 'http://localhost:1234/v1', local: true, keyOptional: true,
    keyPlaceholder: 'No key needed', defaultModel: 'local-model', models: ['local-model'], listsModels: true, structured: 'json_schema',
  },
  {
    id: 'custom', label: 'Custom (OpenAI-compatible)', short: 'Custom', kind: 'openai', needsBaseUrl: true, keyOptional: true,
    keyPlaceholder: 'API key (optional)', defaultModel: '', models: [], listsModels: true, structured: 'prompt',
  },
];

export const PROVIDER_IDS = PROVIDERS.map((p) => p.id);
export const DEFAULT_PROVIDER: ProviderId = 'xai';

const BY_ID = new Map<string, ProviderInfo>(PROVIDERS.map((p) => [p.id, p]));

export function isProviderId(v: unknown): v is ProviderId {
  return typeof v === 'string' && BY_ID.has(v);
}

export function getProvider(id: string): ProviderInfo {
  const p = BY_ID.get(id);
  if (!p) throw new Error(`Unknown provider: ${id}`);
  return p;
}

export function providerLabel(id: string): string {
  return BY_ID.get(id)?.label ?? id;
}

/** Hosts the server proxy may call for the fixed providers. */
export const ALLOWED_HOSTS: ReadonlySet<string> = new Set(
  PROVIDERS.filter((p) => p.baseUrl && !p.local).map((p) => new URL(p.baseUrl!).host),
);

/** Env var names the proxy reads as fallbacks (a browser key always wins). */
export const ENV_KEYS: Partial<Record<ProviderId, string>> = Object.fromEntries(
  PROVIDERS.filter((p) => p.envKey).map((p) => [p.id, p.envKey!]),
);

/** Models that reject a custom temperature (OpenAI reasoning models and GPT-5). */
export const NO_TEMPERATURE_RE = /^(o\d|gpt-5)/i;
