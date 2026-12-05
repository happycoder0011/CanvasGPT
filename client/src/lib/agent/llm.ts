import type { ChatMessage, LLMClient, LLMResponse, ToolCall } from './types';
import { useCanvasStore } from '@/stores/canvas.store';
import { localBookSummary, localChapterSummary } from './synthesis';

export const XAI_DEFAULT_MODEL = 'grok-4.7';
export const AGENT_ENDPOINT = '/api/agent/chat';

export class LLMError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

export interface XaiOptions {
  apiKey?: string;
  model?: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Talks to the app's own proxy (Express locally, Pages Function when deployed),
 * which forwards to https://api.x.ai/v1/chat/completions. The browser key travels
 * in X-API-Key; if absent, the proxy falls back to its XAI_API_KEY env var.
 */
export function createXaiLLM(opts: XaiOptions): LLMClient {
  const doFetch = opts.fetchImpl ?? fetch;
  return async ({ messages, tools }) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Provider': 'xai' };
    if (opts.apiKey) headers['X-API-Key'] = opts.apiKey;
    const res = await doFetch(opts.endpoint ?? AGENT_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: opts.model || XAI_DEFAULT_MODEL, messages, tools, tool_choice: 'auto', temperature: 0.2 }),
    });
    const data = await res.json().catch(() => ({})) as { error?: string | { message?: string }; choices?: { message?: LLMResponse }[] };
    if (!res.ok) {
      const msg = typeof data.error === 'string' ? data.error : data.error?.message;
      throw new LLMError(msg || `Agent request failed (${res.status})`, res.status);
    }
    const msg = data.choices?.[0]?.message;
    if (!msg) throw new LLMError('Empty response from model');
    return { content: msg.content ?? null, tool_calls: msg.tool_calls?.length ? msg.tool_calls : undefined };
  };
}

// ─────────────────────────────────────────────────────────────
// Offline rules "LLM": no network, deterministic. Same tool path as the real model.
// ─────────────────────────────────────────────────────────────

interface Hints {
  guess?: string;
  currentChapter?: { id: string; title: string } | null;
  matches?: { id: string; kind?: string; title: string; score: number }[];
  likelyDuplicate?: { id: string; title: string; score: number } | null;
}

export function extractTag(text: string, tag: string): string | null {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text);
  return m ? m[1]!.trim() : null;
}

let seq = 0;
const call = (name: string, args: Record<string, unknown>): ToolCall => ({
  id: `off_${++seq}`, type: 'function', function: { name, arguments: JSON.stringify(args) },
});

const EDGE_FOR: Record<string, string> = { example: 'example-of', quote: 'supports', reflection: 'about', question: 'about', definition: 'defines', takeaway: 'leads-to' };

export function createOfflineLLM(store = useCanvasStore): LLMClient {
  return async ({ messages }) => {
    const user = messages.find((m) => m.role === 'user')?.content ?? '';
    const last = messages[messages.length - 1]!;
    const mode = /^mode=(\w+)/.exec(user)?.[1] ?? 'note';

    if (mode === 'synthesis') {
      if (last.role === 'tool') return { content: 'done' };
      const s = store.getState();
      const calls: ToolCall[] = [];
      for (const b of Object.values(s.blocks)) {
        if (b.meta.kind !== 'chapter') continue;
        const content = localChapterSummary(b.id, s.blocks, s.connections);
        if (content) calls.push(call('upsert_summary', { scope: 'chapter', chapterId: b.id, content }));
      }
      const book = s.book.rootId ? localBookSummary(s.book.rootId, s.blocks, s.connections) : null;
      if (book) calls.push(call('upsert_summary', { scope: 'book', content: book }));
      return calls.length ? { content: null, tool_calls: calls } : { content: 'nothing to summarise' };
    }

    const note = extractTag(user, 'note') ?? '';
    if (mode === 'command') {
      if (last.role === 'tool') return { content: 'done' };
      if (/\b(layout|tidy|organi[sz]e|reorgani[sz]e|arrange|clean ?up)\b/i.test(note)) return { content: null, tool_calls: [call('auto_layout', {})] };
      return { content: null, tool_calls: [call('reply', { text: 'Offline mode only places notes, tidies and summarises. Add your xAI key in Settings for commands.' })] };
    }

    let hints: Hints = {};
    try { hints = JSON.parse(extractTag(user, 'hints') ?? '{}'); } catch { /* ignore */ }

    if (last.role === 'tool') {
      // Second round: optionally add one semantic link from the new node to the best match.
      const prev = [...messages].reverse().find((m) => m.role === 'assistant') as ChatMessage | undefined;
      const created = prev?.tool_calls?.find((c) => c.function.name === 'create_block');
      const already = messages.some((m) => m.tool_calls?.some((c) => c.function.name === 'connect'));
      if (created && !already) {
        let newId: string | undefined;
        try { newId = JSON.parse(last.content ?? '{}').id; } catch { /* ignore */ }
        const best = hints.matches?.find((m) => m.score >= 0.3 && m.id !== hints.currentChapter?.id);
        if (newId && best && best.id !== newId) {
          return { content: null, tool_calls: [call('connect', { fromId: newId, toId: best.id, relation: EDGE_FOR[hints.guess ?? ''] ?? 'relates-to' })] };
        }
      }
      return { content: 'done' };
    }

    if (hints.likelyDuplicate) {
      return { content: null, tool_calls: [call('update_block', { id: hints.likelyDuplicate.id, append: note })] };
    }
    const args: Record<string, unknown> = { kind: hints.guess ?? 'idea', content: note };
    if (hints.currentChapter) args.parentId = hints.currentChapter.id;
    return { content: null, tool_calls: [call('create_block', args)] };
  };
}
